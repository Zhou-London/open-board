import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  BoardIntentRequest,
  BoardState,
  PermissionMode,
  Widget,
  WsEvent,
} from './types.js';

/**
 * Storage adapter registered by a downstream app to map prefixed boardIds
 * (e.g. `vault:<slug>/<nodeId>`) onto domain-owned storage directories.
 */
export interface BoardStorageAdapter {
  prefix: string;
  resolveBoardDir(boardId: string): Promise<string | null>;
  resolveBoardCwd?(boardId: string): Promise<string | null>;
  buildWidgetHtmlUrl?(boardId: string, widgetId: string): string;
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

export interface ExtensionRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  method: string;
  readJsonBody: <T = unknown>() => Promise<T>;
  sendJson: (status: number, body: unknown) => void;
  sendError: (status: number, message: string, extra?: Record<string, unknown>) => void;
}

export interface OpenBoardExtensionApi {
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
  registerRouteHandler(handler: (ctx: ExtensionRouteContext) => Promise<boolean>): void;
}

/**
 * Lightweight code-level extension hook for downstream apps built on Open Board.
 */
export interface OpenBoardExtension {
  readonly id: string;
  setup(api: OpenBoardExtensionApi): Promise<void> | void;
  teardown?(): Promise<void> | void;
}
