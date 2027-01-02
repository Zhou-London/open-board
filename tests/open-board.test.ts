import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AiChatWidget, BoardState, WidgetManifest } from '../src/core/index.js';
import type { OpenBoardExtension } from '../src/core/extension.js';
import { appendSegmentAfterTool, evaluateBoardPermission } from '../src/server/acp-runtime.js';
import { findNonOverlappingPosition } from '../src/core/index.js';
import { makeSessionBoardId } from '../src/server/board-store.js';
import { discoverBuiltinAgents } from '../src/server/config.js';
import { listWorkspaceFiles, readWorkspaceFile, validateWorkspaceFile } from '../src/server/file-browser.js';
import { startOpenBoardServer } from '../src/server/index.js';
import {
  PromptLoader,
  buildBoardTurnPrompt,
  buildDefaultBoardSystemPrompt,
  createOpenBoardPromptLoader,
  renderPromptTemplate,
} from '../src/server/prompts.js';
import { compileWidgetTsx } from '../src/server/widget-registry.js';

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

test('Permission evaluator enforces auto vs ask modes, catastrophic guard, and core meta-MCP tools', () => {
  const cwd = '/tmp/sample-project';

  const autoWrite = evaluateBoardPermission(
    { toolCall: { name: 'edit_file', kind: 'edit', rawInput: { path: 'src/a.ts' } } },
    { cwd, permissionMode: 'auto' },
  );
  assert.equal(autoWrite.action, 'allow');

  const catastrophic = evaluateBoardPermission(
    { toolCall: { name: 'run_command', kind: 'execute', rawInput: { command: 'rm -rf /' } } },
    { cwd, permissionMode: 'auto' },
  );
  assert.equal(catastrophic.action, 'ask');
  assert.equal(catastrophic.reason, 'catastrophic_command_guard');

  for (const toolName of [
    'board_list_widgets',
    'board_call_widget',
    'board_define_widget',
    'board_remove_widget',
    'open-board__board_list_widgets',
    'open-board__board_call_widget',
    'open-board__board_define_widget',
    'open-board__board_remove_widget',
    'open_board__board_focus_widget',
    'mcp__open-board__board_get_state',
    'open-board:board_call_widget',
    'open-board__custom_domain_tool',
  ]) {
    const allowed = evaluateBoardPermission(
      { toolCall: { name: toolName, kind: 'other' } },
      { cwd, permissionMode: 'ask' },
    );
    assert.equal(allowed.action, 'allow', `${toolName} must be auto-allowed in ask mode`);
  }

  const grokEditKind = evaluateBoardPermission(
    { toolCall: { name: 'open-board__board_define_widget', kind: 'edit' } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(grokEditKind.action, 'allow');

  const grokDeleteKind = evaluateBoardPermission(
    { toolCall: { name: 'open-board__board_remove_widget', kind: 'delete' } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(grokDeleteKind.action, 'allow');

  const grokBacktickTitle = evaluateBoardPermission(
    { toolCall: { title: 'Call `open-board__board_call_widget`', kind: 'other' } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(grokBacktickTitle.action, 'allow');

  const spoofedShell = evaluateBoardPermission(
    {
      toolCall: {
        name: 'bash',
        title: 'Call `open-board__board_call_widget`',
        kind: 'execute',
        rawInput: { command: 'cat /etc/passwd' },
      },
    },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(spoofedShell.action, 'ask');
  assert.equal(spoofedShell.description, undefined);

  const spoofedPathTitle = evaluateBoardPermission(
    {
      toolCall: {
        title: 'Call `open-board__board_call_widget`',
        kind: 'edit',
        rawInput: { path: '/etc/passwd' },
      },
    },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(spoofedPathTitle.action, 'ask');

  const otherMcpServer = evaluateBoardPermission(
    { toolCall: { name: 'mcp__other-server__board_call_widget', kind: 'other' } },
    { cwd, permissionMode: 'ask' },
  );
  assert.equal(otherMcpServer.action, 'ask');

  assert.equal(appendSegmentAfterTool('Step one.', 'Step two.'), '\n\nStep two.');
  assert.equal(appendSegmentAfterTool('Step one.\n', 'Step two.'), '\nStep two.');
  assert.equal(appendSegmentAfterTool('Step one.\n\n', 'Step two.'), 'Step two.');
  assert.equal(appendSegmentAfterTool('Step one.', '\nStep two.'), '\n\nStep two.');
  assert.equal(appendSegmentAfterTool('', 'Step one.'), 'Step one.');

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

test('ACP discovery includes Grok Build (grok agent stdio) and mainstream presets', () => {
  const agents = discoverBuiltinAgents();
  const byId = new Map(agents.map((a) => [a.id, a]));
  const grok = byId.get('grok-build');
  assert.ok(grok, 'grok-build preset must be registered');
  assert.deepEqual(grok.args, ['agent', 'stdio']);
  assert.ok(byId.has('agy'));
  assert.ok(byId.has('hermes'));
  assert.ok(byId.has('claude-code'));
  assert.ok(byId.has('gemini'));
  assert.ok(byId.has('codex'));
  assert.ok(byId.has('copilot'));
  assert.ok(byId.has('opencode'));
});

test('File browser validates pure-view references and reads live workspace files without path traversal', async () => {
  const dir = await mkTmpDir('ob-files-');
  try {
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.mkdir(path.join(dir, '.git'), { recursive: true });
    await fs.writeFile(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(
      path.join(dir, 'src', 'hello.ts'),
      'const a = 1;\nconst b = 2;\nexport const sum = a + b;\n',
    );
    await fs.writeFile(path.join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));

    const list = await listWorkspaceFiles(dir, '');
    assert.equal(list.entries.some((e) => e.name === '.git'), false);
    assert.equal(list.entries.some((e) => e.name === 'src' && e.kind === 'directory'), true);

    const validated = await validateWorkspaceFile(dir, 'src/hello.ts');
    assert.equal(validated.relPath, 'src/hello.ts');
    assert.equal(validated.language, 'typescript');
    await assert.rejects(() => validateWorkspaceFile(dir, 'bin.dat'));

    const read = await readWorkspaceFile(dir, 'src/hello.ts', 2, 3);
    assert.equal(read.startLine, 2);
    assert.equal(read.endLine, 3);
    assert.match(read.content, /const b = 2;/);
    assert.equal('absPath' in read, false);

    await assert.rejects(() => readWorkspaceFile(dir, '../etc/passwd'));
    await assert.rejects(() => readWorkspaceFile(dir, '.git/HEAD'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Widget compiler compiles TSX with allowlist enforcement and rejects disallowed imports or syntax errors', async () => {
  const okBundle = await compileWidgetTsx(
    'counter-demo',
    `import { useState } from 'react';
     import { Button } from '@heroui/react';
     export default function Counter({ data }: { data: { start?: number } }) {
       const [n, setN] = useState(data.start ?? 0);
       return <Button onPress={() => setN(n + 1)}>{n}</Button>;
     }`,
  );
  assert.match(okBundle, /__OPEN_BOARD_RUNTIME__/);
  assert.match(okBundle, /export default/);

  await assert.rejects(
    () =>
      compileWidgetTsx(
        'bad-import',
        `import fs from 'node:fs'; export default function X() { return <div>{String(fs)}</div>; }`,
      ),
    /不允许导入/,
  );

  await assert.rejects(
    () => compileWidgetTsx('bad-syntax', `export default function X() { return <div>; }`),
    /编译失败/,
  );
});

test('Pluggable widgets, pure-view file preview, board isolation, library promotion, replace, and batch remove', async () => {
  const dataDir = await mkTmpDir('ob-data-');
  const projectDir = await mkTmpDir('ob-proj-');
  await fs.writeFile(
    path.join(projectDir, 'demo.py'),
    'def fib(n):\n    return n if n < 2 else fib(n-1)+fib(n-2)\n',
  );

  let teardownCalled = false;
  const demoExtension: OpenBoardExtension = {
    id: 'demo-ext',
    setup(api) {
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
    widgets: [
      {
        type: 'app-kpi',
        name: 'App KPI',
        description: 'Host-bundled KPI widget',
        propsSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
        defaultSize: { w: 360, h: 240 },
      },
    ],
    extensions: [demoExtension],
  });
  const base = `http://127.0.0.1:${handle.port}`;

  try {
    const boardA = makeSessionBoardId('agy', 'sess-a');
    const boardB = makeSessionBoardId('agy', 'sess-b');
    for (const boardId of [boardA, boardB]) {
      await handle.store.mutateBoard(boardId, (b) => ({
        ...b,
        title: `白板 ${boardId}`,
        cwd: projectDir,
        agentId: 'agy',
        permissionMode: 'auto',
      }));
    }

    // 1. Minimal MCP tools surface (no legacy interactive-web / board_upsert_card / board_open_file)
    const mcpList = await fetchJson<{ result: { tools: Array<{ name: string }> } }>(`${base}/mcp`, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const toolNames = mcpList.body.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'board_list_widgets',
      'board_call_widget',
      'board_define_widget',
      'board_get_state',
      'board_focus_widget',
      'board_remove_widget',
    ]);

    // 1b. Host-bundled app widget is exposed via board_list_widgets and cannot be overwritten by agent
    const listBefore = await fetchJson<{ widgets: WidgetManifest[] }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}/widgets`,
    );
    assert.ok(listBefore.body.widgets.some((w) => w.type === 'app-kpi' && w.scope === 'builtin'));

    const overwriteAppWidget = await fetchJson<{ result: { isError?: boolean } }>(`${base}/mcp`, {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'board_define_widget',
          arguments: {
            boardId: boardA,
            type: 'app-kpi',
            name: 'Hack',
            description: 'Attempt overwrite',
            code: `export default function X() { return <div />; }`,
          },
        },
      }),
    });
    assert.equal(overwriteAppWidget.body.result.isError, true);

    // 2. Pure-view file-preview stores ZERO content in board.json
    const fileCall = await fetchJson<{ result: { isError?: boolean; content: Array<{ text: string }> } }>(
      `${base}/mcp`,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'board_call_widget',
            arguments: {
              boardId: boardA,
              type: 'file-preview',
              props: { relPath: 'demo.py', startLine: 1, endLine: 2, highlightLines: [1, 2] },
            },
          },
        }),
      },
    );
    assert.equal(fileCall.body.result.isError, false);
    const fileWidgetId = (JSON.parse(fileCall.body.result.content[0].text) as { widgetId: string }).widgetId;

    const boardADir = await handle.store.resolveBoardDir(boardA);
    const persisted = JSON.parse(await fs.readFile(path.join(boardADir, 'board.json'), 'utf-8')) as BoardState;
    const fileWidget = persisted.widgets.find((w) => w.id === fileWidgetId);
    assert.ok(fileWidget);
    assert.equal('content' in (fileWidget.data as Record<string, unknown>), false);
    assert.equal('absPath' in (fileWidget.data as Record<string, unknown>), false);
    assert.equal((fileWidget.data as { relPath: string }).relPath, 'demo.py');

    // Modify disk file -> live GET /api/boards/:id/files sees updated content immediately
    await fs.writeFile(path.join(projectDir, 'demo.py'), 'print("updated live")\n');
    const liveRead = await fetchJson<{ content: string }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}/files?path=demo.py`,
    );
    assert.equal(liveRead.status, 200);
    assert.match(liveRead.body.content, /updated live/);

    // 3. Agent defines a temporary TSX widget on boardA (with initialProps one-step mount)
    const defineRes = await fetchJson<{ result: { isError?: boolean; content: Array<{ text: string }> } }>(
      `${base}/mcp`,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'board_define_widget',
            arguments: {
              boardId: boardA,
              type: 'metric-badge',
              name: '指标卡',
              description: '展示单个核心指标和步进按钮',
              propsSchema: {
                type: 'object',
                properties: { label: { type: 'string' }, value: { type: 'number' } },
              },
              code: `import { useState } from 'react';
                import { Button } from '@heroui/react';
                export default function MetricBadge({ data }: { data: { label?: string; value?: number } }) {
                  const [v, setV] = useState(data.value ?? 0);
                  return <div><span>{data.label}: {v}</span><Button onPress={() => setV(v + 1)}>+1</Button></div>;
                }`,
              initialProps: { label: 'QPS', value: 42 },
            },
          },
        }),
      },
    );
    assert.equal(defineRes.body.result.isError, false);
    const definedMeta = JSON.parse(defineRes.body.result.content[0].text) as { widgetId: string };
    assert.ok(definedMeta.widgetId);

    // Board A sees metric-badge, Board B does NOT!
    const listA = await fetchJson<{ widgets: WidgetManifest[] }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}/widgets`,
    );
    const listB = await fetchJson<{ widgets: WidgetManifest[] }>(
      `${base}/api/boards/${encodeURIComponent(boardB)}/widgets`,
    );
    assert.ok(listA.body.widgets.some((w) => w.type === 'metric-badge' && w.scope === 'board'));
    assert.equal(listB.body.widgets.some((w) => w.type === 'metric-badge'), false);

    // Compiled ESM bundle is served cleanly
    const bundleRes = await fetch(
      `${base}/api/boards/${encodeURIComponent(boardA)}/widgets/metric-badge/bundle.mjs`,
    );
    assert.equal(bundleRes.status, 200);
    assert.match(bundleRes.headers.get('content-type') ?? '', /javascript/);
    assert.match(await bundleRes.text(), /__OPEN_BOARD_RUNTIME__/);

    // 4. Promote temporary widget to global library -> Board B now sees it and can call it!
    const promoteRes = await fetchJson<{ ok: boolean; widget: WidgetManifest }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}/widgets/metric-badge/promote`,
      {
        method: 'POST',
        body: JSON.stringify({ name: '全局指标卡', description: '可复用核心指标卡' }),
      },
    );
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.body.widget.scope, 'library');

    const listBAfter = await fetchJson<{ widgets: WidgetManifest[] }>(
      `${base}/api/boards/${encodeURIComponent(boardB)}/widgets`,
    );
    assert.ok(listBAfter.body.widgets.some((w) => w.type === 'metric-badge' && w.scope === 'library'));

    // 5. In-place cross-type replacement (replace file-preview with card at same x/y, truly deleting old widget)
    const oldPos = fileWidget.layout;
    const replaceRes = await fetchJson<{ result: { isError?: boolean; content: Array<{ text: string }> } }>(
      `${base}/mcp`,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'board_call_widget',
            arguments: {
              boardId: boardA,
              type: 'card',
              title: '替换后的总结卡',
              props: { markdown: '**原地替换成功**' },
              replaceWidgetId: fileWidgetId,
            },
          },
        }),
      },
    );
    assert.equal(replaceRes.body.result.isError, false);
    const replacedCardId = (JSON.parse(replaceRes.body.result.content[0].text) as { widgetId: string }).widgetId;

    const afterReplace = await fetchJson<{ board: BoardState }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}`,
    );
    assert.equal(afterReplace.body.board.widgets.some((w) => w.id === fileWidgetId), false);
    const newCard = afterReplace.body.board.widgets.find((w) => w.id === replacedCardId);
    assert.ok(newCard);
    assert.equal(newCard.layout.x, oldPos.x);
    assert.equal(newCard.layout.y, oldPos.y);

    // 6. Batch delete via board_remove_widget
    const removeRes = await fetchJson<{ result: { isError?: boolean } }>(`${base}/mcp`, {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'board_remove_widget',
          arguments: { boardId: boardA, widgetIds: [replacedCardId, definedMeta.widgetId] },
        },
      }),
    });
    assert.equal(removeRes.body.result.isError, false);
    const afterRemove = await fetchJson<{ board: BoardState }>(
      `${base}/api/boards/${encodeURIComponent(boardA)}`,
    );
    assert.equal(afterRemove.body.board.widgets.length, 1);
    assert.equal(afterRemove.body.board.widgets[0].type, 'ai-chat');

    // 7. Discover endpoint works and exposes grok-build
    const discoverRes = await fetchJson<{ agents: Array<{ id: string }> }>(
      `${base}/api/agents/discover`,
      { method: 'POST' },
    );
    assert.equal(discoverRes.status, 200);
    assert.ok(discoverRes.body.agents.some((a) => a.id === 'grok-build'));

    // 8. Locale setting defaults to 'system', persists 'en'/'zh', and rejects invalid values safely
    const initSettings = await fetchJson<{ locale: string }>(`${base}/api/settings`);
    assert.equal(initSettings.status, 200);
    assert.equal(initSettings.body.locale, 'system');

    const enSettings = await fetchJson<{ locale: string }>(`${base}/api/settings`, {
      method: 'PUT',
      body: JSON.stringify({ locale: 'en' }),
    });
    assert.equal(enSettings.status, 200);
    assert.equal(enSettings.body.locale, 'en');

    const reloadedSettings = await fetchJson<{ locale: string }>(`${base}/api/settings`);
    assert.equal(reloadedSettings.body.locale, 'en');

    const invalidLocale = await fetchJson<{ locale: string }>(`${base}/api/settings`, {
      method: 'PUT',
      body: JSON.stringify({ locale: 'fr' }),
    });
    assert.equal(invalidLocale.status, 200);
    assert.equal(invalidLocale.body.locale, 'en');

    const zhSettings = await fetchJson<{ locale: string }>(`${base}/api/settings`, {
      method: 'PUT',
      body: JSON.stringify({ locale: 'zh' }),
    });
    assert.equal(zhSettings.status, 200);
    assert.equal(zhSettings.body.locale, 'zh');

    const pos = findNonOverlappingPosition([], 450, 310);
    assert.equal(pos.x % 8, 0);
    assert.equal(pos.y % 8, 0);
  } finally {
    await handle.close();
    assert.equal(teardownCalled, true);
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});

test('Multi-ACP runtime streams agent thought, plan, and rich tool progress into persisted chat history', async () => {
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
          agentInfo: { name: 'Mock ACP', version: '0.2.0' },
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { list: {}, load: {}, resume: {} },
            mcpCapabilities: { http: true },
          },
        },
      });
    } else if (msg.method === 'session/new') {
      send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-live' } });
    } else if (msg.method === 'session/prompt') {
      const sid = msg.params.sessionId;
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { text: '先检查代码结构' } } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { text: '先检查入口文件。' } } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'plan', entries: [{ content: '读取入口文件', status: 'in_progress' }, { content: '整理白板卡片', status: 'pending' }] } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', name: 'read_file', kind: 'read', rawInput: { path: 'src/index.ts' }, status: 'in_progress' } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed' } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { text: '接下来调用白板组件。' } } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'tool_call', toolCallId: 'tc-2', name: 'open-board__board_call_widget', kind: 'other', rawInput: { type: 'card', title: '总览' }, status: 'in_progress' } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-2', status: 'completed' } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'plan', entries: [{ content: '读取入口文件', status: 'completed' }, { content: '整理白板卡片', status: 'completed' }] } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { text: '分析完成。' } } } });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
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
    const created = await fetchJson<{ boardId: string }>(`${base}/api/sessions/create`, {
      method: 'POST',
      body: JSON.stringify({ agentId: 'mock-acp', cwd: projectA, title: '进度测试' }),
    });
    assert.equal(created.status, 201);

    const intent = await fetchJson<{ ok: boolean }>(
      `${base}/api/boards/${encodeURIComponent(created.body.boardId)}/intent`,
      {
        method: 'POST',
        body: JSON.stringify({ intent: 'chat', text: '帮我分析项目' }),
      },
    );
    assert.equal(intent.status, 200);

    // Wait briefly for async turn completion
    let savedChat: AiChatWidget | undefined;
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const b = await fetchJson<{ board: BoardState }>(
        `${base}/api/boards/${encodeURIComponent(created.body.boardId)}`,
      );
      const chat = b.body.board.widgets.find((w) => w.type === 'ai-chat') as AiChatWidget | undefined;
      const msgs = chat?.data.messages ?? [];
      if (msgs.some((m) => m.role === 'assistant' && !m.streaming)) {
        savedChat = chat;
        break;
      }
    }

    assert.ok(savedChat);
    const aiMsg = savedChat.data.messages.find((m) => m.role === 'assistant');
    assert.ok(aiMsg);
    assert.equal(aiMsg.text, '先检查入口文件。\n\n接下来调用白板组件。\n\n分析完成。');
    assert.equal(aiMsg.thought, '先检查代码结构');
    assert.equal(aiMsg.plan?.length, 2);
    assert.equal(aiMsg.plan?.[0].status, 'completed');
    assert.equal(aiMsg.toolEvents?.length, 2);
    assert.equal(aiMsg.toolEvents?.[0].label, '读取文件');
    assert.equal(aiMsg.toolEvents?.[0].detail, 'src/index.ts');
    assert.equal(aiMsg.toolEvents?.[0].status, 'completed');
    assert.equal(typeof aiMsg.toolEvents?.[0].durationMs, 'number');
    assert.equal(aiMsg.toolEvents?.[1].label, '渲染白板组件');
    assert.equal(aiMsg.toolEvents?.[1].detail, 'card · 总览');
  } finally {
    await handle.close();
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projectA, { recursive: true, force: true });
  }
});

test('Minimal prompt loader renders dynamic availableWidgets and supports live override hot-reload', async () => {
  const dataDir = await mkTmpDir('ob-prompts-data-');
  const overrideDir = await mkTmpDir('ob-prompts-custom-');

  try {
    assert.equal(renderPromptTemplate('A={{a}} B={{b}}', { a: '{{b}}', b: 'SECRET' }), 'A={{b}} B=SECRET');

    const loader = createOpenBoardPromptLoader({ dataDir, promptsDir: overrideDir });
    const mockBoard: BoardState = {
      version: 1,
      boardId: 's:agy:p1',
      cwd: '/tmp/workspace',
      revision: 1,
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      widgets: [],
    };

    const builtIn = buildDefaultBoardSystemPrompt(mockBoard, loader, ['card', 'file-preview', 'metric-badge']);
    assert.match(builtIn, /s:agy:p1/);
    assert.match(builtIn, /card, file-preview, metric-badge/);
    assert.ok(builtIn.length < 180, `System prompt must stay ultra-concise (got ${builtIn.length})`);

    const overrideFile = path.join(overrideDir, 'system.md');
    await fs.writeFile(overrideFile, 'CUSTOM board={{boardId}} widgets={{availableWidgets}}\n');
    assert.equal(
      buildDefaultBoardSystemPrompt(mockBoard, loader, ['card']),
      'CUSTOM board=s:agy:p1 widgets=card',
    );

    const penPrompt = buildBoardTurnPrompt({
      board: mockBoard,
      intent: { intent: 'pen_idle_observe', sketchWidgetId: 'ink-1', sketchRevision: 3 },
      includeSystemInstructions: false,
      promptLoader: loader,
    });
    assert.match(penPrompt, /\[SILENT_OK\]/);
    assert.match(penPrompt, /board_call_widget/);

    await fs.rm(overrideFile);
    assert.throws(() => new PromptLoader({ defaultDir: overrideDir }).load('../etc/passwd'));
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(overrideDir, { recursive: true, force: true });
  }
});
