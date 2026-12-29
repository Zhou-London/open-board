import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { evaluateBoardPermission } from '../src/acp-runtime.js';
import { findNonOverlappingPosition, makeSessionBoardId } from '../src/board-store.js';
import { listWorkspaceFiles, readWorkspaceFile } from '../src/file-browser.js';
import { startOpenBoardServer } from '../src/index.js';
import { discoverExternalPlugin } from '../src/plugin-host.js';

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

test('Permission evaluator enforces auto vs ask modes, catastrophic guard, and plugin hooks', () => {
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

test('External plugin discovery rejects missing manifests and accepts root or .ops/board-plugin layouts', async () => {
  const dir = await mkTmpDir('ob-plug-disc-');
  try {
    await assert.rejects(() => discoverExternalPlugin(path.join(dir, 'nope')));
    await assert.rejects(() => discoverExternalPlugin(dir), /open-board-plugin\.json/);

    const nested = path.join(dir, '.ops', 'board-plugin');
    await fs.mkdir(path.join(nested, 'dist'), { recursive: true });
    await fs.writeFile(path.join(nested, 'dist', 'server.mjs'), 'export function createPlugin() { return {}; }\n');
    await fs.writeFile(path.join(nested, 'dist', 'web.js'), 'export default { id: "demo", routes: [] };\n');
    await fs.writeFile(
      path.join(nested, 'open-board-plugin.json'),
      JSON.stringify({
        id: 'demo-nested',
        name: 'Demo Nested',
        version: '0.1.0',
        description: 'Nested discovery test',
        server: './dist/server.mjs',
        web: './dist/web.js',
      }),
    );

    const found = await discoverExternalPlugin(dir);
    assert.equal(found.manifest.id, 'demo-nested');
    assert.equal(found.pluginDir, nested);
    assert.equal(found.webRelPath, 'dist/web.js');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Standalone Open Board server: settings, dynamic external plugin lifecycle, asset serving, core MCP tools, and file preview', async () => {
  const dataDir = await mkTmpDir('ob-data-');
  const projectDir = await mkTmpDir('ob-proj-');
  const extPluginDir = await mkTmpDir('ob-ext-plugin-');
  await fs.writeFile(path.join(projectDir, 'demo.py'), 'def fib(n):\n    return n if n < 2 else fib(n-1)+fib(n-2)\n');

  // Create a real external ESM plugin on disk (server + web + css + manifest)
  await fs.mkdir(path.join(extPluginDir, 'dist'), { recursive: true });
  await fs.writeFile(
    path.join(extPluginDir, 'dist', 'server.mjs'),
    `export function createPlugin() {
  return {
    id: 'demo-ext',
    name: 'Demo External Plugin',
    description: 'Dynamic ESM plugin test',
    navLabel: 'Demo',
    basePath: '/demo',
    async validateConfig(cfg) {
      if (cfg.workspace !== 'valid-token') {
        return { ok: false, error: 'workspace 必须为 valid-token' };
      }
      return { ok: true };
    },
    async activate(api) {
      api.registerMcpTool({
        definition: { name: 'demo_ping', description: 'Ping from external plugin', inputSchema: { type: 'object', properties: {} } },
        handler: async () => ({ content: [{ type: 'text', text: 'pong' }] }),
      });
      api.registerRouteHandler(async (ctx) => {
        if (ctx.method === 'GET' && ctx.pathname === '/api/plugins/demo-ext/ping') {
          ctx.sendJson(200, { ok: true, from: 'demo-ext' });
          return true;
        }
        return false;
      });
    },
  };
}
`,
  );
  await fs.writeFile(
    path.join(extPluginDir, 'dist', 'web.js'),
    'export default { id: "demo-ext", routes: [] };\n',
  );
  await fs.writeFile(path.join(extPluginDir, 'dist', 'web.css'), '.demo-ext { color: var(--accent); }\n');
  await fs.writeFile(
    path.join(extPluginDir, 'open-board-plugin.json'),
    JSON.stringify({
      id: 'demo-ext',
      name: 'Demo External Plugin',
      version: '0.1.0',
      description: 'Dynamic ESM plugin test',
      navLabel: 'Demo',
      basePath: '/demo',
      server: './dist/server.mjs',
      web: './dist/web.js',
      css: './dist/web.css',
      configFields: [{ key: 'workspace', label: 'Workspace Token', type: 'text' }],
    }),
  );

  const handle = await startOpenBoardServer({
    dataDir,
    host: '127.0.0.1',
    port: 0,
  });
  const base = `http://127.0.0.1:${handle.port}`;

  try {
    // 1. Health & Settings persistence (boots with 0 plugins by default!)
    const health = await fetchJson<{ ok: boolean; name: string; plugins: unknown[] }>(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.name, 'open-board');
    assert.equal(health.body.plugins.length, 0);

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

    // 2. Registering non-plugin dir fails with 400
    const badReg = await fetchJson(`${base}/api/plugins/register`, {
      method: 'POST',
      body: JSON.stringify({ sourcePath: projectDir }),
    });
    assert.equal(badReg.status, 400);

    // 3. Register valid external plugin (default disabled)
    const reg = await fetchJson<{ plugin: { id: string; status: string } }>(`${base}/api/plugins/register`, {
      method: 'POST',
      body: JSON.stringify({ sourcePath: extPluginDir, enabled: false }),
    });
    assert.equal(reg.status, 200);
    assert.equal(reg.body.plugin.id, 'demo-ext');
    assert.equal(reg.body.plugin.status, 'disabled');

    // 4. Enabling with INVALID config degrades cleanly (status: 'error', routes/assets NOT mounted)
    const badPlugin = await fetchJson<{ plugin: { status: string; error?: string; webEntryUrl?: string } }>(
      `${base}/api/plugins/demo-ext`,
      {
        method: 'PUT',
        body: JSON.stringify({ enabled: true, config: { workspace: 'wrong' } }),
      },
    );
    assert.equal(badPlugin.status, 200);
    assert.equal(badPlugin.body.plugin.status, 'error');
    assert.match(badPlugin.body.plugin.error ?? '', /valid-token/);
    assert.equal(badPlugin.body.plugin.webEntryUrl, undefined);

    const blockedPing = await fetchJson(`${base}/api/plugins/demo-ext/ping`);
    assert.equal(blockedPing.status, 404);

    // 5. Enabling with VALID config activates routes + MCP + web/css asset serving!
    const goodPlugin = await fetchJson<{
      plugin: { status: string; webEntryUrl?: string; cssEntryUrl?: string };
    }>(`${base}/api/plugins/demo-ext`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: true, config: { workspace: 'valid-token' } }),
    });
    assert.equal(goodPlugin.status, 200);
    assert.equal(goodPlugin.body.plugin.status, 'active');
    assert.ok(goodPlugin.body.plugin.webEntryUrl?.startsWith('/api/plugins/demo-ext/assets/'));
    assert.ok(goodPlugin.body.plugin.cssEntryUrl?.startsWith('/api/plugins/demo-ext/assets/'));

    const pingRes = await fetchJson<{ ok: boolean; from: string }>(`${base}/api/plugins/demo-ext/ping`);
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.body.from, 'demo-ext');

    const webAsset = await fetch(`${base}${goodPlugin.body.plugin.webEntryUrl}`);
    assert.equal(webAsset.status, 200);
    assert.match(await webAsset.text(), /demo-ext/);

    // 6. Core board CRUD + Core MCP tools + External Plugin MCP tool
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

    // Disable external plugin live -> routes & web assets cleanly unmount!
    const disabled = await fetchJson<{ plugin: { status: string } }>(
      `${base}/api/plugins/demo-ext`,
      { method: 'PUT', body: JSON.stringify({ enabled: false }) },
    );
    assert.equal(disabled.body.plugin.status, 'disabled');
    const pingAfterDisable = await fetchJson(`${base}/api/plugins/demo-ext/ping`);
    assert.equal(pingAfterDisable.status, 404);

    // Remove external plugin cleanly
    const removed = await fetchJson<{ ok: boolean; plugins: unknown[] }>(
      `${base}/api/plugins/demo-ext`,
      { method: 'DELETE' },
    );
    assert.equal(removed.status, 200);
    assert.equal(removed.body.plugins.length, 0);

    // Check 8px placement grid snapping
    const pos = findNonOverlappingPosition([], 450, 310);
    assert.equal(pos.x % 8, 0);
    assert.equal(pos.y % 8, 0);
  } finally {
    await handle.close();
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
    await fs.rm(extPluginDir, { recursive: true, force: true });
  }
});

test('stdio MCP bridge transparently forwards JSON-RPC requests to local Streamable HTTP /mcp', async () => {
  const { spawn } = await import('node:child_process');
  const dataDir = await mkTmpDir('ob-bridge-');
  const handle = await startOpenBoardServer({ dataDir, host: '127.0.0.1', port: 0 });

  try {
    const bridgePath = path.resolve(
      process.cwd(),
      'dist/src/mcp-stdio-bridge.js',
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
      externalPlugins: [],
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
