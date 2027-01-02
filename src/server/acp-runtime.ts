import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isOpenBoardServerName,
  parseToolName,
  type AcpAgentCapabilities,
  type AcpAgentProfile,
  type AgentPlanEntry,
  type ChatMessage,
  type PermissionMode,
  type PermissionOption,
  type PermissionRequestEvent,
  type PermissionResolveRequest,
  type ToolEventSummary,
} from '../core/index.js';
import type { PermissionHookInput, PermissionHookResult } from '../core/extension.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type AcpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'audio'; mimeType: string; data: string };

export interface AcpConfigOptionChoice {
  value: string;
  name?: string;
}

export interface AcpConfigOption {
  id: string;
  name?: string;
  currentValue?: string;
  options?: AcpConfigOptionChoice[];
}

export interface AcpTurnHandlers {
  onChunk?: (delta: string, fullText: string) => void;
  onThoughtChunk?: (delta: string, fullThought: string) => void;
  onPlanUpdate?: (entries: AgentPlanEntry[]) => void;
  onToolEvent?: (tool: ToolEventSummary) => void;
}

export interface AcpPromptResult {
  stopReason: string;
  text: string;
  thought: string;
  plan: AgentPlanEntry[];
  durationMs: number;
}

export interface AcpListedSession {
  sessionId: string;
  cwd: string;
  title: string;
  updatedAt: string;
}

export interface RawPermissionParams {
  sessionId?: string;
  toolCall?: {
    toolCallId?: string;
    title?: string;
    name?: string;
    kind?: string;
    rawInput?: Record<string, unknown>;
    locations?: Array<{ path?: string }>;
  };
  options?: PermissionOption[];
}

export interface PermissionEvaluationContext {
  boardId?: string;
  cwd: string;
  permissionMode: PermissionMode;
  pluginHooks?: Array<(input: PermissionHookInput) => PermissionHookResult | null>;
}

export interface PermissionDecision {
  action: 'allow' | 'ask';
  reason: string;
  toolName: string;
  title: string;
  description?: string;
  command?: string;
  targetPath?: string;
}

const READ_TOOL_NAMES = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'find_by_name',
  'grep_search',
  'read_resource',
  'list_resources',
  'glob',
  'grep',
  'read',
  'ls',
]);
const WRITE_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write_to_file',
  'apply_patch',
  'create_file',
  'edit',
  'write',
]);
const EXEC_TOOL_NAMES = new Set([
  'run_command',
  'bash',
  'shell',
  'execute_command',
  'terminal',
  'delete_file',
  'remove_file',
]);
const CATASTROPHIC_CMD_RE =
  /(?:^|\s|;|&|\|)(?:rm\s+-[^\s]*r[^\s]*f[^\s]*\s+\/(?:\s|$|\*)|mkfs(?:\.[a-z0-9]+)?\s|dd\s+if=.*of=\/dev\/|shutdown\s|reboot\b|:\(\)\s*\{)/i;

const TOOL_LABELS: Record<string, string> = {
  board_list_widgets: '查询可用组件',
  board_call_widget: '渲染白板组件',
  board_define_widget: '编写自定义组件',
  board_get_state: '读取白板状态',
  board_focus_widget: '聚焦白板组件',
  board_remove_widget: '删除白板组件',
  read_file: '读取文件',
  view_file: '查看文件',
  read: '读取文件',
  edit_file: '编辑文件',
  write_file: '写入文件',
  apply_patch: '修改代码',
  edit: '编辑文件',
  write: '写入文件',
  list_dir: '浏览目录',
  find_by_name: '查找文件',
  glob: '查找文件',
  grep_search: '检索代码',
  grep: '检索代码',
  run_command: '执行命令',
  bash: '执行命令',
  shell: '执行命令',
  terminal: '执行命令',
  search_web: '联网搜索',
};

function extractString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function isPathInsideDir(parentDir: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveCandidatePath(cwd: string, rawPath: string): string {
  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(cwd, rawPath);
}

function friendlyToolLabel(rawName: string): string {
  const { bareName } = parseToolName(rawName);
  return TOOL_LABELS[bareName] ?? bareName;
}

function countTrailingNewlines(text: string): number {
  let count = 0;
  for (let i = text.length - 1; i >= 0 && text[i] === '\n'; i -= 1) count += 1;
  return count;
}

function countLeadingNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length && text[i] === '\n'; i += 1) count += 1;
  return count;
}

export function appendSegmentAfterTool(existing: string, delta: string): string {
  if (!delta) return '';
  if (!existing.trimEnd()) return delta;
  const needed = Math.max(0, 2 - countTrailingNewlines(existing) - countLeadingNewlines(delta));
  return `${'\n'.repeat(needed)}${delta}`;
}

function appendTurnChunk(
  existing: string,
  delta: string,
  needsBreak: boolean,
): { text: string; effectiveDelta: string; needsBreak: boolean } | null {
  if (!delta) return null;
  if (needsBreak) {
    if (!delta.trim() && !delta.includes('\n')) return null;
    const effectiveDelta = appendSegmentAfterTool(existing, delta);
    return { text: existing + effectiveDelta, effectiveDelta, needsBreak: false };
  }
  return { text: existing + delta, effectiveDelta: delta, needsBreak: false };
}

function truncateLine(text: string, maxLen: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > maxLen ? `${single.slice(0, maxLen - 1)}…` : single;
}

function extractTextFromChunkContent(content: unknown): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(extractTextFromChunkContent).join('');
  if (typeof content === 'object') {
    const rec = content as Record<string, unknown>;
    if (typeof rec.text === 'string') return rec.text;
    if (rec.content) return extractTextFromChunkContent(rec.content);
  }
  return '';
}

function extractToolDetail(update: Record<string, unknown>, rawName: string): string | undefined {
  const rawInput = (update.rawInput ?? update.input ?? {}) as Record<string, unknown>;
  const locations = Array.isArray(update.locations)
    ? (update.locations as Array<{ path?: string }>)
    : [];
  const locPath = locations.find((l) => typeof l?.path === 'string' && l.path.trim())?.path?.trim();

  const command = extractString(rawInput, ['CommandLine', 'command', 'cmd', 'script']);
  if (command) return truncateLine(command, 72);

  const filePath =
    extractString(rawInput, ['relPath', 'Path', 'path', 'file_path', 'TargetFile', 'filePath']) ??
    locPath;
  if (filePath) return truncateLine(filePath, 72);

  const widgetType = extractString(rawInput, ['type']);
  const widgetTitle = extractString(rawInput, ['title', 'name']);
  if (widgetType && widgetTitle) return truncateLine(`${widgetType} · ${widgetTitle}`, 72);
  if (widgetType) return truncateLine(widgetType, 72);

  const query = extractString(rawInput, ['query', 'pattern', 'Query', 'Pattern', 'widgetId']);
  if (query) return truncateLine(query, 72);

  const title = typeof update.title === 'string' ? update.title.trim() : '';
  if (title && title !== rawName && title !== friendlyToolLabel(rawName)) {
    return truncateLine(title, 72);
  }
  return undefined;
}

function extractToolOutput(update: Record<string, unknown>): string | undefined {
  const fromContent = extractTextFromChunkContent(update.content);
  if (fromContent.trim()) return truncateLine(fromContent, 200);
  if (typeof update.rawOutput === 'string' && update.rawOutput.trim()) {
    return truncateLine(update.rawOutput, 200);
  }
  if (update.rawOutput && typeof update.rawOutput === 'object') {
    const rec = update.rawOutput as Record<string, unknown>;
    const msg = extractString(rec, ['error', 'message', 'output', 'stdout', 'stderr']);
    if (msg) return truncateLine(msg, 200);
  }
  return undefined;
}

function normalizePlanEntries(raw: unknown): AgentPlanEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: AgentPlanEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const content = extractString(rec, ['content', 'title', 'text', 'step']);
    if (!content) continue;
    const rawStatus = String(rec.status ?? 'pending').toLowerCase();
    const status: AgentPlanEntry['status'] =
      rawStatus === 'completed' || rawStatus === 'done'
        ? 'completed'
        : rawStatus === 'in_progress' || rawStatus === 'running'
          ? 'in_progress'
          : 'pending';
    entries.push({ content: truncateLine(content, 120), status });
  }
  return entries;
}

export function evaluateBoardPermission(
  params: RawPermissionParams,
  ctx: PermissionEvaluationContext,
): PermissionDecision {
  const tc = params.toolCall ?? {};
  const rawInput = tc.rawInput ?? {};
  const explicitToolName = (
    tc.name ||
    extractString(rawInput, ['tool', 'tool_name', 'name']) ||
    ''
  )
    .trim()
    .toLowerCase();
  const toolName = (
    tc.name ||
    extractString(rawInput, ['tool', 'tool_name', 'name']) ||
    tc.title ||
    tc.kind ||
    'unknown_tool'
  ).trim();
  const lowerTool = toolName.toLowerCase();
  const kind = (tc.kind ?? '').toLowerCase();

  const command = extractString(rawInput, ['CommandLine', 'command', 'cmd', 'script']);
  const rawPath =
    extractString(rawInput, [
      'Path',
      'path',
      'file_path',
      'TargetFile',
      'filePath',
      'DirectoryPath',
    ]) || tc.locations?.find((l) => typeof l?.path === 'string')?.path;
  const resolvedPath = rawPath ? resolveCandidatePath(ctx.cwd, rawPath) : undefined;
  const serverName = extractString(rawInput, ['serverName', 'server_name', 'ServerName']);

  const baseInfo = {
    toolName,
    title: tc.title || toolName,
    command,
    targetPath: resolvedPath,
  };

  if (command && CATASTROPHIC_CMD_RE.test(command)) {
    return { ...baseInfo, action: 'ask', reason: 'catastrophic_command_guard' };
  }

  if (ctx.permissionMode === 'auto') {
    return { ...baseInfo, action: 'allow', reason: 'auto_permission_mode' };
  }

  const explicitParsed = explicitToolName ? parseToolName(explicitToolName) : null;
  const titleParsed = !explicitParsed && tc.title ? parseToolName(tc.title) : null;
  const resolvedBareName = explicitParsed?.bareName ?? titleParsed?.bareName ?? lowerTool;

  const isExecOrWriteTool =
    Boolean(command) ||
    EXEC_TOOL_NAMES.has(resolvedBareName) ||
    EXEC_TOOL_NAMES.has(lowerTool) ||
    WRITE_TOOL_NAMES.has(resolvedBareName) ||
    WRITE_TOOL_NAMES.has(lowerTool);

  const isCoreMcp =
    isOpenBoardServerName(serverName) ||
    Boolean(explicitParsed?.isOpenBoardMcp) ||
    Boolean(titleParsed?.isOpenBoardMcp && !resolvedPath);

  if (!isExecOrWriteTool && isCoreMcp) {
    return { ...baseInfo, action: 'allow', reason: 'open_board_mcp_tool' };
  }

  const isExecOrDelete = isExecOrWriteTool || kind === 'execute' || kind === 'delete';
  const isWriteOrEdit = kind === 'edit' || kind === 'write';

  if (ctx.pluginHooks && ctx.pluginHooks.length > 0) {
    const hookInput: PermissionHookInput = {
      boardId: ctx.boardId,
      cwd: ctx.cwd,
      permissionMode: ctx.permissionMode,
      toolName,
      explicitToolName,
      kind,
      command,
      resolvedPath,
      serverName,
    };
    for (const hook of ctx.pluginHooks) {
      const verdict = hook(hookInput);
      if (verdict) {
        return { ...baseInfo, action: verdict.action, reason: verdict.reason };
      }
    }
  }

  if (
    !isExecOrDelete &&
    !isWriteOrEdit &&
    (kind === 'read' || READ_TOOL_NAMES.has(resolvedBareName) || READ_TOOL_NAMES.has(lowerTool))
  ) {
    const gitDir = path.join(path.resolve(ctx.cwd), '.git');
    if (!resolvedPath) return { ...baseInfo, action: 'allow', reason: 'read_tool' };
    if (isPathInsideDir(ctx.cwd, resolvedPath) && !isPathInsideDir(gitDir, resolvedPath)) {
      return { ...baseInfo, action: 'allow', reason: 'read_inside_cwd' };
    }
    return { ...baseInfo, action: 'ask', reason: 'read_outside_cwd' };
  }

  return { ...baseInfo, action: 'ask', reason: 'ask_mode_requires_approval' };
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  method: string;
}

interface PendingPermission {
  request: PermissionRequestEvent;
  rpcId: number | string;
  resolveRpc: (result: unknown) => void;
  timer: NodeJS.Timeout;
}

interface ActiveTurnState {
  turnId: string;
  sessionId: string;
  startedMs: number;
  text: string;
  thought: string;
  needsTextBreak: boolean;
  needsThoughtBreak: boolean;
  plan: AgentPlanEntry[];
  tools: Map<string, ToolEventSummary & { startedMs: number }>;
  handlers: AcpTurnHandlers;
  silent: boolean;
}

interface SessionReplayCollector {
  messages: ChatMessage[];
  activeRole: 'user' | 'assistant' | null;
  activeText: string;
  needsTextBreak: boolean;
}

interface SessionMetaBinding {
  boardId: string;
  roomKey: string;
  cwd: string;
  permissionMode: PermissionMode;
}

export interface AcpClientConnectionOptions {
  profile: AcpAgentProfile;
  getMcpUrl: () => string;
  getPermissionHooks: () => Array<(input: PermissionHookInput) => PermissionHookResult | null>;
  onPermissionRequest: (event: PermissionRequestEvent) => void;
  onPermissionResolved: (roomKey: string, requestId: string, decision: string) => void;
}

function parseCapabilities(raw: Record<string, unknown> | undefined): AcpAgentCapabilities {
  const sc = (raw?.sessionCapabilities ?? raw?.session_capabilities ?? {}) as Record<
    string,
    unknown
  >;
  const pc = (raw?.promptCapabilities ?? raw?.prompt_capabilities ?? {}) as Record<string, unknown>;
  const mc = (raw?.mcpCapabilities ?? raw?.mcp_capabilities ?? {}) as Record<string, unknown>;
  const meta = (raw?._meta ?? {}) as Record<string, unknown>;
  const agyMeta = (meta.antigravity ?? {}) as Record<string, unknown>;
  const spMeta = (agyMeta.systemPrompt ?? {}) as Record<string, unknown>;

  return {
    loadSession: Boolean(raw?.loadSession ?? raw?.load_session ?? sc.load),
    listSessions: Boolean(sc.list),
    resumeSession: Boolean(sc.resume),
    httpMcp: Boolean(mc.http),
    imagePrompt: Boolean(pc.image),
    audioPrompt: Boolean(pc.audio),
    systemPromptAppend: Boolean(spMeta.append),
  };
}

export class AcpClientConnection {
  profile: AcpAgentProfile;
  private readonly getMcpUrl: () => string;
  private readonly getPermissionHooks: () => Array<
    (input: PermissionHookInput) => PermissionHookResult | null
  >;
  private readonly onPermissionRequest: (event: PermissionRequestEvent) => void;
  private readonly onPermissionResolved: (
    roomKey: string,
    requestId: string,
    decision: string,
  ) => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private nextId = 1;
  private stdoutBuf = '';
  private stderrTail: string[] = [];
  private version: string | undefined;
  private capabilities: AcpAgentCapabilities = {
    loadSession: false,
    listSessions: false,
    resumeSession: false,
    httpMcp: false,
    imagePrompt: false,
    audioPrompt: false,
    systemPromptAppend: false,
  };
  private lastError: string | undefined;

  private readonly pendingRpcs = new Map<number, PendingRpc>();
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private readonly activeTurns = new Map<string, ActiveTurnState>();
  private readonly replayCollectors = new Map<string, SessionReplayCollector>();
  private readonly sessionBindings = new Map<string, SessionMetaBinding>();
  private readonly sessionConfigs = new Map<string, AcpConfigOption[]>();
  private readonly sessionModes = new Map<
    string,
    { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> }
  >();
  private readonly loadedSessions = new Set<string>();
  private readonly busyRooms = new Set<string>();

  constructor(options: AcpClientConnectionOptions) {
    this.profile = options.profile;
    this.getMcpUrl = options.getMcpUrl;
    this.getPermissionHooks = options.getPermissionHooks;
    this.onPermissionRequest = options.onPermissionRequest;
    this.onPermissionResolved = options.onPermissionResolved;
  }

  updateProfile(next: AcpAgentProfile): void {
    this.profile = next;
  }

  isConnected(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null;
  }

  isRoomBusy(roomKey: string): boolean {
    return this.busyRooms.has(roomKey);
  }

  getSnapshot(): AcpAgentProfile {
    return {
      ...this.profile,
      connected: this.isConnected(),
      version: this.version,
      capabilities: this.isConnected() ? { ...this.capabilities } : undefined,
      error: this.lastError,
    };
  }

  bindSessionMeta(sessionId: string, binding: SessionMetaBinding): void {
    this.sessionBindings.set(sessionId, binding);
  }

  updateSessionPermissionMode(sessionId: string, mode: PermissionMode): void {
    const existing = this.sessionBindings.get(sessionId);
    if (existing) existing.permissionMode = mode;
    if (this.isConnected() && this.loadedSessions.has(sessionId)) {
      void this.trySyncNativeMode(sessionId, mode);
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.isConnected()) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.spawnAndInitialize().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async spawnAndInitialize(): Promise<void> {
    if (!this.profile.installed) {
      this.lastError = `未找到可执行命令：${this.profile.command}`;
      throw new Error(this.lastError);
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SSH_CONNECTION: process.env.SSH_CONNECTION || '1',
      ...(this.profile.env ?? {}),
    };

    const child = spawn(this.profile.command, this.profile.args, {
      cwd: this.profile.defaultCwd || process.cwd(),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child = child;
    this.stdoutBuf = '';
    this.stderrTail = [];
    this.loadedSessions.clear();
    this.lastError = undefined;

    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (chunk: string) => this.handleStdout(chunk));

    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        this.stderrTail.push(s);
        if (this.stderrTail.length > 40) this.stderrTail.shift();
      }
    });

    const onTermination = (reason: string) => {
      if (this.child === child) this.child = null;
      this.loadedSessions.clear();
      this.lastError = reason;
      for (const [id, pending] of this.pendingRpcs.entries()) {
        clearTimeout(pending.timer);
        pending.reject(
          new Error(`ACP process terminated (${reason}) while waiting for ${pending.method}`),
        );
        this.pendingRpcs.delete(id);
      }
      for (const [reqId, perm] of this.pendingPermissions.entries()) {
        clearTimeout(perm.timer);
        this.pendingPermissions.delete(reqId);
      }
    };

    child.on('error', (err) => onTermination(`spawn error: ${err.message}`));
    child.on('exit', (code, signal) =>
      onTermination(`exit code=${code ?? 'null'} signal=${signal ?? 'null'}`),
    );

    const initRes = (await this.sendRequest(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'open-board', version: '0.3.0' },
      },
      20_000,
    )) as {
      agentInfo?: { name?: string; version?: string };
      agentCapabilities?: Record<string, unknown>;
    };

    this.version = initRes?.agentInfo?.version;
    this.capabilities = parseCapabilities(initRes?.agentCapabilities);
  }

  private handleStdout(chunk: string): void {
    this.stdoutBuf += chunk;
    const lines = this.stdoutBuf.split('\n');
    this.stdoutBuf = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      this.handleJsonRpcMessage(msg);
    }
  }

  private handleJsonRpcMessage(msg: Record<string, unknown>): void {
    const hasId = msg.id !== undefined && msg.id !== null;
    const hasMethod = typeof msg.method === 'string';

    if (hasId && !hasMethod) {
      const id = Number(msg.id);
      const pending = this.pendingRpcs.get(id);
      if (!pending) return;
      this.pendingRpcs.delete(id);
      clearTimeout(pending.timer);
      if (msg.error) {
        const errObj = msg.error as { message?: string; code?: number };
        pending.reject(
          new Error(errObj.message || `ACP error ${errObj.code ?? ''} on ${pending.method}`),
        );
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (hasId && hasMethod) {
      const method = String(msg.method);
      const rpcId = msg.id as number | string;
      const params = (msg.params ?? {}) as Record<string, unknown>;
      if (method === 'session/request_permission') {
        void this.handlePermissionRequest(rpcId, params as unknown as RawPermissionParams);
      } else {
        this.writeJsonRpc({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unsupported client method: ${method}` },
        });
      }
      return;
    }

    if (hasMethod && String(msg.method) === 'session/update') {
      this.handleSessionUpdate((msg.params ?? {}) as Record<string, unknown>);
    }
  }

  private handleSessionUpdate(params: Record<string, unknown>): void {
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
    const update = (params.update ?? params) as Record<string, unknown>;
    const kind = String(update.sessionUpdate ?? update.type ?? '');

    const collector = this.replayCollectors.get(sessionId);
    if (collector) {
      if (kind === 'tool_call' || kind === 'tool_call_update') {
        if (collector.activeRole === 'assistant' && collector.activeText.length > 0) {
          collector.needsTextBreak = true;
        }
        return;
      }
      if (kind === 'user_message_chunk' || kind === 'agent_message_chunk') {
        const role: 'user' | 'assistant' = kind === 'user_message_chunk' ? 'user' : 'assistant';
        const delta = extractTextFromChunkContent(update.content ?? update.text ?? update.delta);
        if (delta) {
          if (collector.activeRole && collector.activeRole !== role && collector.activeText.trim()) {
            collector.messages.push({
              id: `hist_${crypto.randomBytes(4).toString('hex')}`,
              role: collector.activeRole,
              text: collector.activeText,
              createdAt: new Date().toISOString(),
            });
            collector.activeText = '';
            collector.needsTextBreak = false;
          }
          collector.activeRole = role;
          const next = appendTurnChunk(
            collector.activeText,
            delta,
            role === 'assistant' && collector.needsTextBreak,
          );
          if (next) {
            collector.activeText = next.text;
            collector.needsTextBreak = next.needsBreak;
          }
        }
      }
      return;
    }

    const turn = this.activeTurns.get(sessionId);
    if (!turn) return;

    if (kind === 'agent_message_chunk') {
      const delta = extractTextFromChunkContent(update.content ?? update.text ?? update.delta);
      const next = appendTurnChunk(turn.text, delta, turn.needsTextBreak);
      if (next) {
        turn.text = next.text;
        turn.needsTextBreak = next.needsBreak;
        turn.handlers.onChunk?.(next.effectiveDelta, turn.text);
      }
      return;
    }

    if (kind === 'agent_thought_chunk') {
      const delta = extractTextFromChunkContent(update.content ?? update.text ?? update.delta);
      if (delta && turn.text.length > 0) turn.needsTextBreak = true;
      const next = appendTurnChunk(turn.thought, delta, turn.needsThoughtBreak);
      if (next) {
        turn.thought = next.text;
        turn.needsThoughtBreak = next.needsBreak;
        turn.handlers.onThoughtChunk?.(next.effectiveDelta, turn.thought);
      }
      return;
    }

    if (kind === 'plan') {
      const entries = normalizePlanEntries(update.entries);
      turn.plan = entries;
      turn.handlers.onPlanUpdate?.(entries);
      return;
    }

    if (kind === 'tool_call' || kind === 'tool_call_update') {
      if (turn.text.length > 0) turn.needsTextBreak = true;
      if (turn.thought.length > 0) turn.needsThoughtBreak = true;
      const id = String(update.toolCallId ?? update.id ?? `tool_${Date.now()}`);
      const prev = turn.tools.get(id);
      const rawName = String(update.name ?? update.title ?? prev?.name ?? update.kind ?? 'tool');
      const rawStatus = String(
        update.status ?? (kind === 'tool_call' ? 'in_progress' : prev?.status ?? 'in_progress'),
      ).toLowerCase();
      const status: ToolEventSummary['status'] =
        rawStatus === 'completed' || rawStatus === 'done' || rawStatus === 'succeeded'
          ? 'completed'
          : rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'cancelled'
            ? 'failed'
            : 'running';

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const startedMs = prev?.startedMs ?? nowMs;
      const startedAt = prev?.startedAt ?? nowIso;
      const toolKind =
        (typeof update.kind === 'string' && update.kind.trim()) || prev?.kind || undefined;
      const detail = extractToolDetail(update, rawName) ?? prev?.detail;
      const output = extractToolOutput(update) ?? prev?.output;
      const durationMs = status === 'running' ? undefined : Math.max(0, nowMs - startedMs);

      const entry: ToolEventSummary & { startedMs: number } = {
        id,
        name: prev?.name && kind === 'tool_call_update' && !update.name ? prev.name : rawName,
        kind: toolKind,
        status,
        label: friendlyToolLabel(
          prev?.name && kind === 'tool_call_update' && !update.name ? prev.name : rawName,
        ),
        detail,
        output,
        startedAt,
        updatedAt: nowIso,
        durationMs,
        startedMs,
      };
      turn.tools.set(id, entry);

      const { startedMs: _ignored, ...summary } = entry;
      turn.handlers.onToolEvent?.(summary);
    }
  }

  private pickOptionId(
    options: PermissionOption[] | undefined,
    preferredKinds: string[],
  ): string {
    const list = Array.isArray(options) ? options : [];
    for (const kind of preferredKinds) {
      const found = list.find((o) => o.kind === kind);
      if (found) return found.optionId;
    }
    return list[0]?.optionId ?? 'allow_once';
  }

  private async handlePermissionRequest(
    rpcId: number | string,
    params: RawPermissionParams,
  ): Promise<void> {
    const sessionId = params.sessionId ?? '';
    const binding = this.sessionBindings.get(sessionId);
    const cwd = binding?.cwd || this.profile.defaultCwd || process.cwd();
    const permissionMode: PermissionMode = binding?.permissionMode ?? 'auto';
    const roomKey = binding?.roomKey ?? 'global';
    const options = Array.isArray(params.options) ? params.options : [];

    const decision = evaluateBoardPermission(params, {
      boardId: binding?.boardId,
      cwd,
      permissionMode,
      pluginHooks: this.getPermissionHooks(),
    });

    if (decision.action === 'allow') {
      const optionId = this.pickOptionId(options, ['allow_once', 'allow_always']);
      this.writeJsonRpc({
        jsonrpc: '2.0',
        id: rpcId,
        result: { outcome: { outcome: 'selected', optionId } },
      });
      return;
    }

    const requestId = `perm_${crypto.randomBytes(6).toString('hex')}`;
    const event: PermissionRequestEvent = {
      requestId,
      roomKey,
      sessionId,
      agentId: this.profile.id,
      toolName: decision.toolName,
      title: decision.title,
      description: decision.description,
      command: decision.command,
      targetPath: decision.targetPath,
      options:
        options.length > 0
          ? options
          : [
              { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'allow_always', name: 'Allow always', kind: 'allow_always' },
              { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
            ],
      createdAt: new Date().toISOString(),
    };

    const timer = setTimeout(() => {
      const pending = this.pendingPermissions.get(requestId);
      if (!pending) return;
      this.pendingPermissions.delete(requestId);
      pending.resolveRpc({ outcome: { outcome: 'cancelled' } });
      this.onPermissionResolved(roomKey, requestId, 'timeout');
    }, 120_000);

    this.pendingPermissions.set(requestId, {
      request: event,
      rpcId,
      resolveRpc: (result) => {
        this.writeJsonRpc({ jsonrpc: '2.0', id: rpcId, result });
      },
      timer,
    });

    this.onPermissionRequest(event);
  }

  resolvePermission(requestId: string, body: PermissionResolveRequest): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending) return false;
    this.pendingPermissions.delete(requestId);
    clearTimeout(pending.timer);

    if (body.decision === 'reject') {
      const rejectId =
        body.optionId ||
        this.pickOptionId(pending.request.options, ['reject_once', 'reject_always']);
      pending.resolveRpc({ outcome: { outcome: 'selected', optionId: rejectId } });
    } else {
      const allowId =
        body.optionId ||
        this.pickOptionId(
          pending.request.options,
          body.decision === 'allow_always'
            ? ['allow_always', 'allow_once']
            : ['allow_once', 'allow_always'],
        );
      pending.resolveRpc({ outcome: { outcome: 'selected', optionId: allowId } });
    }

    this.onPermissionResolved(pending.request.roomKey, requestId, body.decision);
    return true;
  }

  private writeJsonRpc(payload: Record<string, unknown>): void {
    if (!this.child || this.child.killed || !this.child.stdin.writable) return;
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private sendRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 180_000,
  ): Promise<unknown> {
    if (!this.child || this.child.killed) {
      return Promise.reject(new Error(`ACP agent ${this.profile.id} is not running`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`ACP request timeout (${timeoutMs}ms): ${method}`));
      }, timeoutMs);
      this.pendingRpcs.set(id, { resolve, reject, timer, method });
      this.writeJsonRpc({ jsonrpc: '2.0', id, method, params });
    });
  }

  private buildMcpServers(): Array<Record<string, unknown>> {
    const url = this.getMcpUrl();
    if (this.capabilities.httpMcp) {
      return [{ type: 'http', name: 'open-board', url, headers: [] }];
    }
    const bridgeScript = path.join(__dirname, 'mcp-stdio-bridge.js');
    return [
      {
        name: 'open-board',
        command: process.execPath,
        args: [bridgeScript, url],
        env: [{ name: 'OPEN_BOARD_MCP_URL', value: url }],
      },
    ];
  }

  async listSessions(): Promise<AcpListedSession[]> {
    await this.ensureStarted();
    if (!this.capabilities.listSessions) return [];
    try {
      const res = (await this.sendRequest('session/list', {}, 15_000)) as {
        sessions?: Array<{
          sessionId?: string;
          cwd?: string;
          title?: string;
          updatedAt?: string;
        }>;
      };
      if (!Array.isArray(res?.sessions)) return [];
      return res.sessions
        .filter((s) => typeof s?.sessionId === 'string' && s.sessionId.trim())
        .map((s) => ({
          sessionId: String(s.sessionId),
          cwd:
            typeof s.cwd === 'string' && s.cwd.trim()
              ? s.cwd.trim()
              : this.profile.defaultCwd || process.cwd(),
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : '未命名会话',
          updatedAt:
            typeof s.updatedAt === 'string' && s.updatedAt.trim()
              ? s.updatedAt
              : new Date().toISOString(),
        }));
    } catch {
      return [];
    }
  }

  private recordSessionMetadata(
    sessionId: string,
    res: {
      configOptions?: AcpConfigOption[];
      modes?: { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> };
    },
  ): void {
    if (Array.isArray(res?.configOptions)) this.sessionConfigs.set(sessionId, res.configOptions);
    if (res?.modes) this.sessionModes.set(sessionId, res.modes);
  }

  private async trySyncNativeMode(sessionId: string, mode: PermissionMode): Promise<void> {
    const modeInfo = this.sessionModes.get(sessionId);
    const available = modeInfo?.availableModes ?? [];
    if (available.length === 0) return;

    const target = available.find((m) => {
      const s = `${m.id} ${m.name ?? ''}`.toLowerCase();
      if (mode === 'auto') {
        return s.includes('auto') || s.includes('bypass') || s.includes('accept') || s.includes('yolo');
      }
      return s.includes('ask') || s.includes('default') || s.includes('plan') || s.includes('manual');
    });
    if (target && target.id !== modeInfo?.currentModeId) {
      try {
        await this.sendRequest('session/set_mode', { sessionId, modeId: target.id }, 8_000);
        this.sessionModes.set(sessionId, { ...modeInfo, currentModeId: target.id });
      } catch {
        // Non-fatal: permission evaluator enforces mode independently
      }
    }
  }

  async createSession(params: {
    cwd: string;
    permissionMode?: PermissionMode;
    systemPromptAppend?: string;
  }): Promise<string> {
    await this.ensureStarted();
    const payload: Record<string, unknown> = {
      cwd: params.cwd,
      mcpServers: this.buildMcpServers(),
    };
    if (this.capabilities.systemPromptAppend && params.systemPromptAppend) {
      payload._meta = {
        antigravity: {
          systemPrompt: { append: params.systemPromptAppend },
        },
      };
    }

    const res = (await this.sendRequest('session/new', payload, 30_000)) as {
      sessionId?: string;
      configOptions?: AcpConfigOption[];
      modes?: { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> };
    };
    if (!res?.sessionId) {
      throw new Error(`ACP ${this.profile.id} session/new returned no sessionId`);
    }
    this.loadedSessions.add(res.sessionId);
    this.recordSessionMetadata(res.sessionId, res);
    if (params.permissionMode) await this.trySyncNativeMode(res.sessionId, params.permissionMode);
    return res.sessionId;
  }

  async loadSessionWithHistory(params: {
    sessionId: string;
    cwd: string;
    permissionMode?: PermissionMode;
  }): Promise<ChatMessage[]> {
    await this.ensureStarted();
    if (!this.capabilities.loadSession) return [];

    const collector: SessionReplayCollector = {
      messages: [],
      activeRole: null,
      activeText: '',
      needsTextBreak: false,
    };
    this.replayCollectors.set(params.sessionId, collector);
    try {
      const res = (await this.sendRequest(
        'session/load',
        {
          sessionId: params.sessionId,
          cwd: params.cwd,
          mcpServers: this.buildMcpServers(),
        },
        30_000,
      )) as {
        configOptions?: AcpConfigOption[];
        modes?: { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> };
      };
      this.loadedSessions.add(params.sessionId);
      this.recordSessionMetadata(params.sessionId, res);
      if (params.permissionMode) await this.trySyncNativeMode(params.sessionId, params.permissionMode);
    } catch {
      // Leave history empty; ensureSession will resume/new on next turn
    } finally {
      this.replayCollectors.delete(params.sessionId);
    }

    if (collector.activeRole && collector.activeText.trim()) {
      collector.messages.push({
        id: `hist_${crypto.randomBytes(4).toString('hex')}`,
        role: collector.activeRole,
        text: collector.activeText,
        createdAt: new Date().toISOString(),
      });
    }
    return collector.messages;
  }

  async ensureSession(params: {
    existingSessionId: string | null;
    cwd: string;
    permissionMode: PermissionMode;
    systemPromptAppend?: string;
  }): Promise<string> {
    await this.ensureStarted();
    const { existingSessionId, cwd, permissionMode, systemPromptAppend } = params;

    if (existingSessionId && this.loadedSessions.has(existingSessionId)) {
      return existingSessionId;
    }

    if (existingSessionId) {
      if (this.capabilities.resumeSession) {
        try {
          const res = (await this.sendRequest(
            'session/resume',
            {
              sessionId: existingSessionId,
              cwd,
              mcpServers: this.buildMcpServers(),
            },
            25_000,
          )) as {
            configOptions?: AcpConfigOption[];
            modes?: { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> };
          };
          this.loadedSessions.add(existingSessionId);
          this.recordSessionMetadata(existingSessionId, res);
          await this.trySyncNativeMode(existingSessionId, permissionMode);
          return existingSessionId;
        } catch {
          // Try session/load before falling back to session/new
        }
      }
      if (this.capabilities.loadSession) {
        try {
          await this.loadSessionWithHistory({ sessionId: existingSessionId, cwd, permissionMode });
          if (this.loadedSessions.has(existingSessionId)) return existingSessionId;
        } catch {
          // Fall through to createSession
        }
      }
    }

    return await this.createSession({ cwd, permissionMode, systemPromptAppend });
  }

  private async switchToFastModel(
    sessionId: string,
  ): Promise<Array<{ configId: string; value: string }>> {
    const opts = this.sessionConfigs.get(sessionId) ?? [];
    const restoreList: Array<{ configId: string; value: string }> = [];

    const modelOpt = opts.find((o) => o.id === 'model');
    if (modelOpt?.options && modelOpt.currentValue) {
      const fastChoice = modelOpt.options.find((c) => {
        const v = `${c.value} ${c.name ?? ''}`.toLowerCase();
        return v.includes('helium') || v.includes('flash') || v.includes('haiku') || v.includes('mini');
      });
      if (fastChoice && fastChoice.value !== modelOpt.currentValue) {
        try {
          await this.sendRequest(
            'session/set_config_option',
            { sessionId, configId: 'model', value: fastChoice.value },
            8_000,
          );
          restoreList.push({ configId: 'model', value: modelOpt.currentValue });
        } catch {
          // Non-fatal
        }
      }
    }

    const effortOpt = opts.find((o) =>
      ['effort', 'reasoning_effort', 'thinking_level', 'thinking'].includes(o.id.toLowerCase()),
    );
    if (effortOpt?.options && effortOpt.currentValue) {
      const lowChoice = effortOpt.options.find((c) => {
        const v = `${c.value} ${c.name ?? ''}`.toLowerCase();
        return v === 'low' || v.includes('low') || v === 'minimal';
      });
      if (lowChoice && lowChoice.value !== effortOpt.currentValue) {
        try {
          await this.sendRequest(
            'session/set_config_option',
            { sessionId, configId: effortOpt.id, value: lowChoice.value },
            8_000,
          );
          restoreList.push({ configId: effortOpt.id, value: effortOpt.currentValue });
        } catch {
          // Non-fatal
        }
      }
    }

    return restoreList;
  }

  private async restoreModelConfigs(
    sessionId: string,
    restoreList: Array<{ configId: string; value: string }>,
  ): Promise<void> {
    for (const item of restoreList) {
      try {
        await this.sendRequest(
          'session/set_config_option',
          { sessionId, configId: item.configId, value: item.value },
          8_000,
        );
      } catch {
        // Non-fatal
      }
    }
  }

  async runPrompt(options: {
    sessionId: string;
    roomKey: string;
    turnId: string;
    blocks: AcpContentBlock[];
    fastLowEffort?: boolean;
    silent?: boolean;
    handlers?: AcpTurnHandlers;
  }): Promise<AcpPromptResult> {
    await this.ensureStarted();
    const { sessionId, roomKey, turnId, blocks, fastLowEffort, silent, handlers } = options;

    this.busyRooms.add(roomKey);
    const turnState: ActiveTurnState = {
      turnId,
      sessionId,
      startedMs: Date.now(),
      text: '',
      thought: '',
      needsTextBreak: false,
      needsThoughtBreak: false,
      plan: [],
      tools: new Map(),
      handlers: handlers ?? {},
      silent: Boolean(silent),
    };
    this.activeTurns.set(sessionId, turnState);

    let restoreList: Array<{ configId: string; value: string }> = [];
    try {
      if (fastLowEffort) restoreList = await this.switchToFastModel(sessionId);

      const safeBlocks = blocks.filter((b) => {
        if (b.type === 'image' && !this.capabilities.imagePrompt) return false;
        if (b.type === 'audio' && !this.capabilities.audioPrompt) return false;
        return true;
      });
      const promptBlocks =
        safeBlocks.length > 0 ? safeBlocks : [{ type: 'text' as const, text: '请继续。' }];

      const res = (await this.sendRequest(
        'session/prompt',
        { sessionId, prompt: promptBlocks },
        300_000,
      )) as { stopReason?: string };

      return {
        stopReason: res?.stopReason ?? 'end_turn',
        text: turnState.text,
        thought: turnState.thought,
        plan: turnState.plan,
        durationMs: Math.max(0, Date.now() - turnState.startedMs),
      };
    } finally {
      this.activeTurns.delete(sessionId);
      this.busyRooms.delete(roomKey);
      if (restoreList.length > 0) await this.restoreModelConfigs(sessionId, restoreList);
    }
  }

  async cancelSession(sessionId: string): Promise<void> {
    if (!this.isConnected()) return;
    try {
      this.writeJsonRpc({
        jsonrpc: '2.0',
        method: 'session/cancel',
        params: { sessionId },
      });
    } catch {
      // Ignore cancel write errors
    }
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (child && !child.killed) child.kill('SIGTERM');
  }
}

export class AcpRuntime {
  private readonly connections = new Map<string, AcpClientConnection>();
  private readonly getMcpUrl: () => string;
  private readonly getPermissionHooks: () => Array<
    (input: PermissionHookInput) => PermissionHookResult | null
  >;
  private readonly onPermissionRequest: (event: PermissionRequestEvent) => void;
  private readonly onPermissionResolved: (
    roomKey: string,
    requestId: string,
    decision: string,
  ) => void;

  constructor(options: {
    profiles: AcpAgentProfile[];
    getMcpUrl: () => string;
    getPermissionHooks: () => Array<(input: PermissionHookInput) => PermissionHookResult | null>;
    onPermissionRequest: (event: PermissionRequestEvent) => void;
    onPermissionResolved: (roomKey: string, requestId: string, decision: string) => void;
  }) {
    this.getMcpUrl = options.getMcpUrl;
    this.getPermissionHooks = options.getPermissionHooks;
    this.onPermissionRequest = options.onPermissionRequest;
    this.onPermissionResolved = options.onPermissionResolved;

    for (const profile of options.profiles) {
      this.registerProfile(profile);
    }
  }

  registerProfile(profile: AcpAgentProfile): void {
    this.connections.set(
      profile.id,
      new AcpClientConnection({
        profile,
        getMcpUrl: this.getMcpUrl,
        getPermissionHooks: this.getPermissionHooks,
        onPermissionRequest: this.onPermissionRequest,
        onPermissionResolved: this.onPermissionResolved,
      }),
    );
  }

  refreshProfiles(profiles: AcpAgentProfile[]): AcpAgentProfile[] {
    const nextIds = new Set(profiles.map((p) => p.id));
    for (const [id, conn] of this.connections.entries()) {
      if (!nextIds.has(id) && !conn.isConnected()) {
        this.connections.delete(id);
      }
    }
    for (const profile of profiles) {
      const existing = this.connections.get(profile.id);
      if (existing) {
        if (!existing.isConnected()) existing.updateProfile(profile);
      } else {
        this.registerProfile(profile);
      }
    }
    return this.listProfiles();
  }

  listProfiles(): AcpAgentProfile[] {
    return Array.from(this.connections.values())
      .map((c) => c.getSnapshot())
      .sort((a, b) => Number(b.installed) - Number(a.installed));
  }

  getDefaultAgentId(preferred?: string | null): string {
    if (preferred && this.connections.has(preferred)) {
      const conn = this.connections.get(preferred)!;
      if (conn.profile.installed) return preferred;
    }
    for (const conn of this.connections.values()) {
      if (conn.profile.installed) return conn.profile.id;
    }
    return this.connections.keys().next().value ?? 'agy';
  }

  getConnection(agentId: string): AcpClientConnection {
    const conn = this.connections.get(agentId);
    if (!conn) throw new Error(`未找到 ACP 客户端：${agentId}`);
    return conn;
  }

  resolvePermission(requestId: string, body: PermissionResolveRequest): boolean {
    for (const conn of this.connections.values()) {
      if (conn.resolvePermission(requestId, body)) return true;
    }
    return false;
  }

  async closeAll(): Promise<void> {
    await Promise.all(Array.from(this.connections.values()).map((c) => c.close()));
  }
}
