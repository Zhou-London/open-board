import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  BoardIntentRequest,
  BoardState,
  PermissionMode,
  PluginConfigField,
  Widget,
  WsEvent,
} from './types.js';

/**
 * Storage adapter registered by a plugin to map prefixed boardIds
 * (e.g. `vault:<slug>/<nodeId>`) onto domain-owned storage directories.
 */
export interface BoardStorageAdapter {
  /** Prefix matched against boardId (e.g. `vault:`) */
  prefix: string;
  /** Resolve the board's on-disk directory (for board.json, widgets/, sketches/) */
  resolveBoardDir(boardId: string): Promise<string | null>;
  /** Optional default cwd when starting an ACP session for this board */
  resolveBoardCwd?(boardId: string): Promise<string | null>;
  /** Optional widget HTML serving URL builder */
  buildWidgetHtmlUrl?(boardId: string, widgetId: string): string;
  /** Optional custom post-load normalization (e.g. hydrating legacy Vault metadata) */
  normalizeLoadedBoard?(boardId: string, board: BoardState): Promise<BoardState>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface McpToolRegistration {
  definition: McpToolDefinition;
  handler: (args: Record<string, unknown>) => Promise<McpToolCallResult>;
}

export interface PermissionHookInput {
  boardId?: string;
  cwd: string;
  permissionMode: PermissionMode;
  toolName: string;
  explicitToolName: string;
  kind: string;
  command?: string;
  resolvedPath?: string;
  serverName?: string;
}

export interface PermissionHookResult {
  action: 'allow' | 'ask';
  reason: string;
}

export interface PromptHookInput {
  board: BoardState;
  intent: BoardIntentRequest;
}

export interface PluginRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  method: string;
  readJsonBody: <T = unknown>() => Promise<T>;
  sendJson: (status: number, body: unknown) => void;
  sendError: (status: number, message: string, extra?: Record<string, unknown>) => void;
}

export interface ServerPluginRuntimeApi {
  readonly dataDir: string;
  readonly mcpBaseUrl: string;
  broadcast(roomKey: string, event: WsEvent): void;
  broadcastAll(event: WsEvent): void;
  loadBoard(boardId: string): Promise<BoardState>;
  saveBoard(boardId: string, board: BoardState): Promise<BoardState>;
  upsertWidget(boardId: string, widget: Widget, focus?: boolean, highlight?: boolean): Promise<BoardState>;
  saveWidgetHtml(boardId: string, widgetId: string, html: string): Promise<string>;
  getBoardCwd(boardId: string): Promise<string>;
  getDefaultAgentId(): string;
  runBoardTurn(params: {
    boardId: string;
    agentId?: string;
    cwd?: string;
    sessionId?: string | null;
    intent: BoardIntentRequest;
    promptText: string;
    systemPromptAppend?: string;
    fastLowEffort?: boolean;
    silent?: boolean;
    skipUserMessage?: boolean;
    userDisplayText?: string;
    imageBase64?: string;
    imageMimeType?: string;
    audioBase64?: string;
    audioMimeType?: string;
  }): Promise<{ turnId: string; sessionId: string; skipped?: boolean; reason?: string }>;
  runStatelessPrompt(params: {
    agentId?: string;
    cwd: string;
    promptText: string;
    imageBase64?: string;
    imageMimeType?: string;
    fastLowEffort?: boolean;
  }): Promise<{ text: string; sessionId: string }>;
  registerStorageAdapter(adapter: BoardStorageAdapter): void;
  registerMcpTool(tool: McpToolRegistration): void;
  registerPermissionHook(hook: (input: PermissionHookInput) => PermissionHookResult | null): void;
  registerPromptHook(hook: (input: PromptHookInput) => Promise<string | null> | string | null): void;
  registerRouteHandler(
    handler: (ctx: PluginRouteContext) => Promise<boolean>,
  ): void;
}

export interface ServerBoardPlugin {
  readonly id: string;
  readonly name: string;
  readonly version?: string;
  readonly description: string;
  readonly navLabel?: string;
  readonly basePath?: string;
  readonly configFields?: PluginConfigField[];
  validateConfig(config: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }>;
  activate(api: ServerPluginRuntimeApi, config: Record<string, unknown>): Promise<void>;
  deactivate?(): Promise<void>;
}

export type ServerBoardPluginFactory = () => ServerBoardPlugin;
