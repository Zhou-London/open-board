import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { BoardState } from '../src/core/index.js';
import type { OpenBoardExtension } from '../src/core/extension.js';
import { evaluateBoardPermission } from '../src/server/acp-runtime.js';
import { findNonOverlappingPosition, makeSessionBoardId } from '../src/server/board-store.js';
import { listWorkspaceFiles, readWorkspaceFile } from '../src/server/file-browser.js';
import { startOpenBoardServer } from '../src/server/index.js';
import {
  PromptLoader,
  buildBoardTurnPrompt,
  buildDefaultBoardSystemPrompt,
  createOpenBoardPromptLoader,
  renderPromptTemplate,
} from '../src/server/prompts.js';

async function mkTmpDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function fetchJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T };
}

test('Permission evaluator enforces auto vs ask modes, catastrophic guard, and extension hooks', () => {
  const cwd = '/tmp/sample-project';

  // Auto mode allows regular shell & edits
  const autoWrite = evaluateBoardPermission(
    { toolCall: { name: 'edit_file', kind: 'edit', rawInput: { path: 'src/a.ts' } } },
    { cwd, permissionMode: 'auto' },
  );
  assert.equal(autoWrite.action, 'allow');
  assert.equal(autoWrite.reason, 'auto_permission_mode');

  // Auto mode still blocks catastrophic rm -rf /
  const catastrophic = evaluateBoardPermission(
    { toolCall: { name: 'run_command', kind: 'execute', rawInput: { command: 'rm -rf /' } } },
    { cwd, permissionMode: 'auto' },
  );
  assert.equal(catastrophic.action, 'ask');
  assert.equal(catastrophic.reason, 'catastrophic_command_guard');

  // Ask mode allows core MCP tools and read-only inside cwd, asks for edits/exec
  const askMcp = evaluateBoardPermission(
    { toolCall: { name: 'board_open_file', kind: 'other' } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(askMcp.action, 'allow');

  const askReadInside = evaluateBoardPermission(
    { toolCall: { name: 'read_file', kind: 'read', rawInput: { path: 'src/app.ts' } } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(askReadInside.action, 'allow');

  const askReadGit = evaluateBoardPermission(
    { toolCall: { name: 'read_file', kind: 'read', rawInput: { path: '.git/config' } } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(askReadGit.action, 'ask');

  const askWrite = evaluateBoardPermission(
    { toolCall: { name: 'write_file', kind: 'write', rawInput: { path: 'src/app.ts' } } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(askWrite.action, 'ask');

  // Extension permission hook can allow domain-specific MCP tool cleanly
  const hookAllowed = evaluateBoardPermission(
    { toolCall: { name: 'demo_ping', kind: 'other' } },
    {
      cwd,
      permissionMode: 'ask',
      pluginHooks: [
        (input) =>
          input.toolName === 'demo_ping' ? { action: 'allow', reason: 'demo_extension_tool' } : null,
      ],
    },
  );
  assert.equal(hookAllowed.action, 'allow');
  assert.equal(hookAllowed.reason, 'demo_extension_tool');
});

test('File browser lists and reads files strictly inside cwd with line slicing and traversal protection', async () => {
  const dir = await mkTmpDir('ob-files-');
  try {
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.mkdir(path.join(dir, '.git'), { recursive: true });
    await fs.writeFile(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(
      path.join(dir, 'src', 'hello.ts'),
      'const a = 1;\nconst b = 2;\nexport const sum = a + b;\n',
    );

    const list = await listWorkspaceFiles(dir, '');
    assert.equal(list.entries.some((e) => e.name === '.git'), false);
    assert.equal(list.entries.some((e) => e.name === 'src' && e.kind === 'directory'), true);

    const read = await readWorkspaceFile(dir, 'src/hello.ts', 2, 3);
    assert.equal(read.language, 'typescript');
    assert.equal(read.startLine, 2);
    assert.equal(read.endLine, 3);
    assert.equal(read.totalLines, 4);
    assert.match(read.content, /const b = 2;/);

    await assert.rejects(() => readWorkspaceFile(dir, '../etc/passwd'));
    await assert.rejects(() => readWorkspaceFile(dir, '.git/HEAD'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Composable Open Board server: settings, code-level extension (routes, MCP tools, storage adapter), core MCP tools, and file preview', async () => {
  const dataDir = await mkTmpDir('ob-data-');
  const projectDir = await mkTmpDir('ob-proj-');
  await fs.writeFile(
    path.join(projectDir, 'demo.py'),
    'def fib(n):\n    return n if n < 2 else fib(n-1)+fib(n-2)\n',
  );

  // Custom directory-mapped storage adapter for `demo:*` boards
  const customStorageDir = await mkTmpDir('ob-demo-boards-');
  let teardownCalled = false;

  const demoExtension: OpenBoardExtension = {
    id: 'demo-ext',
    setup(api) {
      api.registerStorageAdapter({
        prefix: 'demo:',
        async resolveBoardDir(boardId) {
          const key = boardId.slice('demo:'.length).replace(/[^a-zA-Z0-9_-]/g, '_');
          return path.join(customStorageDir, key);
        },
        async resolveBoardCwd() {
          return projectDir;
        },
      });

      api.registerMcpTool({
        definition: {
          name: 'demo_ping',
          description: 'Ping from composable extension',
          inputSchema: { type: 'object', properties: {} },
        },
        handler: async () => ({ content: [{ type: 'text', text: 'pong' }] }),
      });

      api.registerPromptHook(({ board }) =>
        board.boardId.startsWith('demo:') ? 'Demo domain instruction' : null,
      );

      api.registerRouteHandler(async (ctx) => {
        if (ctx.method === 'GET' && ctx.pathname === '/api/demo/ping') {
          ctx.sendJson(200, { ok: true, from: 'demo-ext' });
          return true;
        }
        return false;
      });
    },
    teardown() {
      teardownCalled = true;
    },
  };

  const handle = await startOpenBoardServer({
    appName: 'demo-board',
    dataDir,
    host: '127.0.0.1',
    port: 0,
    extensions: [demoExtension],
  });
  const base = `http://127.0.0.1:${handle.port}`;

  try {
    // 1. Health & Settings persistence
    const health = await fetchJson<{ ok: boolean; name: string }>(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.name, 'demo-board');

    const putSet = await fetchJson<{ fontSize: string; fontFamily: string; defaultPermissionMode: string }>(
      `${base}/api/settings`,
      {
        method: 'PUT',
        body: JSON.stringify({ fontSize: 'lg', fontFamily: 'wenkai', defaultPermissionMode: 'ask' }),
      },
    );
    assert.equal(putSet.status, 200);
    assert.equal(putSet.body.fontSize, 'lg');
    assert.equal(putSet.body.fontFamily, 'wenkai');
    assert.equal(putSet.body.defaultPermissionMode, 'ask');

    // 2. Composable extension route & unknown /api/* returns 404 JSON (not 200 HTML)
    const pingRes = await fetchJson<{ ok: boolean; from: string }>(`${base}/api/demo/ping`);
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.body.from, 'demo-ext');

    const missingApi = await fetchJson<{ error: string }>(`${base}/api/does-not-exist`);
    assert.equal(missingApi.status, 404);

    // 3. Extension storage adapter handles demo:* board persistence on disk
    const customBoardId = 'demo:alpha';
    const savedCustom = await handle.store.mutateBoard(customBoardId, (b) => ({
      ...b,
      title: '扩展白板',
      cwd: projectDir,
    }));
    assert.equal(savedCustom.title, '扩展白板');
    const customOnDisk = JSON.parse(
      await fs.readFile(path.join(customStorageDir, 'alpha', 'board.json'), 'utf-8'),
    ) as BoardState;
    assert.equal(customOnDisk.title, '扩展白板');

    const collectedPrompts = await handle.extensions.collectExtraPrompts({
      board: customOnDisk,
      intent: { intent: 'user_chat', text: 'hi' },
    });
    assert.deepEqual(collectedPrompts, ['Demo domain instruction']);

    // 4. Core board CRUD + Core MCP tools + Extension MCP tool
    const boardId = makeSessionBoardId('agy', 'test-sess-1');
    await handle.store.mutateBoard(boardId, (b) => ({
      ...b,
      title: '测试自由白板',
      cwd: projectDir,
      agentId: 'agy',
      sessionId: 'test-sess-1',
      permissionMode: 'auto',
    }));

    const mcpList = await fetchJson<{ result: { tools: Array<{ name: string }> } }>(`${base}/mcp`, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const toolNames = mcpList.body.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('board_upsert_card'));
    assert.ok(toolNames.includes('board_render_web_widget'));
    assert.ok(toolNames.includes('board_open_file'));
    assert.ok(toolNames.includes('demo_ping'));

    // board_upsert_card
    const cardCall = await fetchJson<{ result: { isError?: boolean } }>(`${base}/mcp`, {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'board_upsert_card',
          arguments: { boardId, title: '架构笔记', markdown: '> [!TIP]\n> 测试成功' },
        },
      }),
    });
    assert.equal(cardCall.body.result.isError, false);

    // board_open_file
    const fileCall = await fetchJson<{ result: { isError?: boolean; content: Array<{ text: string }> } }>(
      `${base}/mcp`,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'board_open_file',
            arguments: { boardId, relPath: 'demo.py', highlightStart: 1, highlightEnd: 2 },
          },
        }),
      },
    );
    assert.equal(fileCall.body.result.isError, false);

    // board_render_web_widget + CSP serving check
    const webCall = await fetchJson<{ result: { isError?: boolean; content: Array<{ text: string }> } }>(
      `${base}/mcp`,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'board_render_web_widget',
            arguments: { boardId, title: '交互演示', html: '<!doctype html><html><body><h1>Hi</h1></body></html>' },
          },
        }),
      },
    );
    assert.equal(webCall.body.result.isError, false);
    const webMeta = JSON.parse(webCall.body.result.content[0].text) as { htmlUrl: string };
    const htmlRes = await fetch(`${base}${webMeta.htmlUrl}`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /data-open-board-bridge="theme"/);

    // Verify board has ai-chat + card + file-preview + interactive-web
    const fetchedBoard = await fetchJson<{ board: { widgets: Array<{ type: string }> } }>(
      `${base}/api/boards/${encodeURIComponent(boardId)}`,
    );
    const types = new Set(fetchedBoard.body.board.widgets.map((w) => w.type));
    assert.ok(types.has('ai-chat'));
    assert.ok(types.has('card'));
    assert.ok(types.has('file-preview'));
    assert.ok(types.has('interactive-web'));

    // Check 8px placement grid snapping
    const pos = findNonOverlappingPosition([], 450, 310);
    assert.equal(pos.x % 8, 0);
    assert.equal(pos.y % 8, 0);
  } finally {
    await handle.close();
    assert.equal(teardownCalled, true);
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
    await fs.rm(customStorageDir, { recursive: true, force: true });
  }
});

test('stdio MCP bridge transparently forwards JSON-RPC requests to local Streamable HTTP /mcp', async () => {
  const { spawn } = await import('node:child_process');
  const dataDir = await mkTmpDir('ob-bridge-');
  const handle = await startOpenBoardServer({ dataDir, host: '127.0.0.1', port: 0 });

  try {
    const bridgePath = path.resolve(
      process.cwd(),
      'dist/server/mcp-stdio-bridge.js',
    );
    const child = spawn(process.execPath, [bridgePath, `http://127.0.0.1:${handle.port}/mcp`], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responseLine = await new Promise<string>((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('stdio bridge timeout'));
      }, 5000);
      child.stdout.setEncoding('utf-8');
      child.stdout.on('data', (chunk: string) => {
        buf += chunk;
        const idx = buf.indexOf('\n');
        if (idx >= 0) {
          clearTimeout(timer);
          resolve(buf.slice(0, idx));
        }
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/list', params: {} })}\n`,
      );
    });

    child.kill('SIGTERM');
    const parsed = JSON.parse(responseLine) as { id: number; result: { tools: Array<{ name: string }> } };
    assert.equal(parsed.id, 42);
    assert.ok(parsed.result.tools.some((t) => t.name === 'board_open_file'));
  } finally {
    await handle.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('Multi-ACP runtime groups sessions by cwd, replays session/load history, and switches permission mode', async () => {
  const dataDir = await mkTmpDir('ob-acp-');
  const projectA = await mkTmpDir('ob-proj-a-');
  const mockAgentScript = path.join(dataDir, 'mock-acp.mjs');

  await fs.writeFile(
    mockAgentScript,
    `#!/usr/bin/env node
let buf = '';
process.stdin.setEncoding('utf-8');
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
process.stdin.on('data', (chunk) => {
  buf += chunk;
  const lines = buf.split('\\n');
  buf = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          agentInfo: { name: 'Mock ACP', version: '0.1.0' },
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { list: {}, load: {}, resume: {} },
            mcpCapabilities: { http: true },
            promptCapabilities: { image: true },
          },
        },
      });
    } else if (msg.method === 'session/list') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          sessions: [
            { sessionId: 'sess-alpha', cwd: ${JSON.stringify(projectA)}, title: '重构认证模块', updatedAt: '2026-12-29T10:00:00Z' },
          ],
        },
      });
    } else if (msg.method === 'session/load') {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '历史提问内容' } },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '历史回答内容' } },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'auto' }, { id: 'default' }] } } });
    } else if (msg.method === 'session/set_mode') {
      send({ jsonrpc: '2.0', id: msg.id, result: {} });
    }
  }
});
`,
    { mode: 0o755 },
  );

  await fs.writeFile(
    path.join(dataDir, 'config.json'),
    JSON.stringify({
      version: 1,
      settings: { defaultPermissionMode: 'auto' },
      agents: [{ id: 'mock-acp', name: 'Mock ACP', command: process.execPath, args: [mockAgentScript], defaultCwd: projectA }],
    }),
  );

  const handle = await startOpenBoardServer({ dataDir, host: '127.0.0.1', port: 0 });
  const base = `http://127.0.0.1:${handle.port}`;

  try {
    // 1. Sessions grouped by project cwd
    const listed = await fetchJson<{
      projects: Array<{ cwd: string; sessions: Array<{ sessionId: string; title: string }> }>;
      totalSessions: number;
    }>(`${base}/api/agents/mock-acp/sessions`);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.totalSessions, 1);
    assert.equal(listed.body.projects[0].cwd, projectA);
    assert.equal(listed.body.projects[0].sessions[0].title, '重构认证模块');

    // 2. Open existing session -> replays history into ai-chat widget!
    const opened = await fetchJson<{
      boardId: string;
      board: {
        permissionMode: string;
        widgets: Array<{ type: string; data: { messages?: Array<{ role: string; text: string }> } }>;
      };
    }>(`${base}/api/sessions/open`, {
      method: 'POST',
      body: JSON.stringify({
        agentId: 'mock-acp',
        sessionId: 'sess-alpha',
        cwd: projectA,
        title: '重构认证模块',
      }),
    });
    assert.equal(opened.status, 200);
    const chat = opened.body.board.widgets.find((w) => w.type === 'ai-chat');
    assert.equal(chat?.data.messages?.length, 2);
    assert.equal(chat?.data.messages?.[0].text, '历史提问内容');
    assert.equal(chat?.data.messages?.[1].text, '历史回答内容');
    assert.equal(opened.body.board.permissionMode, 'auto');

    // 3. Switch permission mode in-session to ask
    const switched = await fetchJson<{ board: { permissionMode: string } }>(
      `${base}/api/boards/${encodeURIComponent(opened.body.boardId)}`,
      { method: 'PUT', body: JSON.stringify({ permissionMode: 'ask' }) },
    );
    assert.equal(switched.status, 200);
    assert.equal(switched.body.board.permissionMode, 'ask');
  } finally {
    await handle.close();
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projectA, { recursive: true, force: true });
  }
});

test('External Markdown prompt loader supports default templates, live mtime hot-reload overrides, fallback on delete, and single-pass rendering', async () => {
  const dataDir = await mkTmpDir('ob-prompts-data-');
  const overrideDir = await mkTmpDir('ob-prompts-custom-');

  try {
    // Single-pass safety: value containing {{other}} must NOT be re-expanded
    const safeRendered = renderPromptTemplate('A={{a}} B={{b}}', {
      a: '{{b}}',
      b: 'SECRET',
    });
    assert.equal(safeRendered, 'A={{b}} B=SECRET');

    const loader = createOpenBoardPromptLoader({ dataDir, promptsDir: overrideDir });
    const mockBoard: BoardState = {
      version: 1,
      boardId: 'session:agy:p1',
      cwd: '/tmp/workspace',
      revision: 1,
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      widgets: [],
    };

    // 1. Built-in default template from prompts/system.md
    const builtIn = buildDefaultBoardSystemPrompt(mockBoard, loader);
    assert.match(builtIn, /board_upsert_card/);
    assert.match(builtIn, /session:agy:p1/);
    assert.match(builtIn, /\/tmp\/workspace/);

    // 2. Drop an override file into overrideDir -> takes effect immediately without restart
    const overrideFile = path.join(overrideDir, 'system.md');
    await fs.writeFile(overrideFile, 'CUSTOM_V1 board={{boardId}}{{cwdClause}}\n');
    assert.equal(
      buildDefaultBoardSystemPrompt(mockBoard, loader),
      'CUSTOM_V1 board=session:agy:p1，工作目录 cwd: `/tmp/workspace`',
    );

    // 3. Edit override file on disk -> hot-reloads on next render
    await fs.writeFile(overrideFile, 'CUSTOM_V2_LONGER board={{boardId}}\n');
    assert.equal(buildDefaultBoardSystemPrompt(mockBoard, loader), 'CUSTOM_V2_LONGER board=session:agy:p1');

    // 4. Pen-idle & generate-widget external templates render cleanly
    const penPrompt = buildBoardTurnPrompt({
      board: mockBoard,
      intent: { intent: 'pen_idle_observe', sketchWidgetId: 'ink-1', sketchRevision: 3 },
      includeSystemInstructions: false,
      promptLoader: loader,
    });
    assert.match(penPrompt, /\[SILENT_OK\]/);
    assert.match(penPrompt, /ink-1/);

    // 5. Removing override file falls back cleanly to built-in default
    await fs.rm(overrideFile);
    assert.match(buildDefaultBoardSystemPrompt(mockBoard, loader), /board_render_web_widget/);

    // 6. Path traversal filenames are rejected
    assert.throws(() => new PromptLoader({ defaultDir: overrideDir }).load('../etc/passwd'));
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(overrideDir, { recursive: true, force: true });
  }
});
