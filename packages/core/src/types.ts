/**
 * @open-board/core — Shared TypeScript contracts for Open Board (Server, Web, Plugins).
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type FontSizePreference = 'sm' | 'md' | 'lg' | 'xl';
export type FontFamilyPreference = 'noto-sans' | 'system' | 'wenkai';
export type PermissionMode = 'auto' | 'ask';

export interface OpenBoardSettings {
  autoObserveOnPenIdle: boolean;
  penIdleDelayMs: number;
  penOnly: boolean;
  theme: ThemePreference;
  fontSize: FontSizePreference;
  fontFamily: FontFamilyPreference;
  defaultAgentId: string | null;
  defaultPermissionMode: PermissionMode;
}

// ---------------------------------------------------------------------------
// ACP Agents & Sessions
// ---------------------------------------------------------------------------

export interface AcpAgentCapabilities {
  loadSession: boolean;
  listSessions: boolean;
  resumeSession: boolean;
  httpMcp: boolean;
  imagePrompt: boolean;
  audioPrompt: boolean;
  systemPromptAppend: boolean;
}

export interface AcpAgentProfile {
  id: string;
  name: string;
  command: string;
  args: string[];
  defaultCwd?: string;
  env?: Record<string, string>;
  builtin?: boolean;
  installed: boolean;
  connected: boolean;
  version?: string;
  capabilities?: AcpAgentCapabilities;
  error?: string;
}

export interface AcpSessionSummary {
  sessionId: string;
  agentId: string;
  boardId: string;
  cwd: string;
  title: string;
  updatedAt: string;
  hasBoard: boolean;
  widgetCount: number;
  permissionMode: PermissionMode;
  pluginId?: string | null;
}

export interface ProjectSessionGroup {
  cwd: string;
  projectName: string;
  latestUpdatedAt: string;
  sessions: AcpSessionSummary[];
}

export interface AgentSessionsResponse {
  agent: AcpAgentProfile;
  projects: ProjectSessionGroup[];
  totalSessions: number;
  boardSessionsCount: number;
}

// ---------------------------------------------------------------------------
// Widgets & Spatial Whiteboard
// ---------------------------------------------------------------------------

export type CoreWidgetType =
  | 'ai-chat'
  | 'card'
  | 'knowledge-card' // Backwards-compatible alias for card (used by existing Vault boards)
  | 'interactive-web'
  | 'ink-group'
  | 'sketch'
  | 'file-preview';

export type WidgetType = CoreWidgetType | (string & {});

export type ObserveState = 'idle' | 'watching' | 'seen' | 'annotated';

export type BoardIntentType =
  | 'chat'
  | 'pen_idle_observe'
  | 'generate_widget'
  | (string & {});

export interface WidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  minimized?: boolean;
}

export interface ChatAttachment {
  kind: 'image' | 'audio';
  mimeType: string;
  label?: string;
  dataUrl?: string;
}

export interface ToolEventSummary {
  id: string;
  name: string;
  status: 'running' | 'completed' | 'failed';
  label: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
  intent?: BoardIntentType;
  streaming?: boolean;
  attachments?: ChatAttachment[];
  toolEvents?: ToolEventSummary[];
}

export interface AiChatWidgetData {
  messages: ChatMessage[];
  observeEnabled: boolean;
  observeState: ObserveState;
  activeTurnId?: string | null;
}

export type SketchTool = 'pen' | 'highlighter' | 'eraser';

export interface SketchStroke {
  id: string;
  tool: SketchTool;
  color: string;
  size: number;
  /** Array of [x, y, pressure] tuples */
  points: [number, number, number][];
}

export interface SketchWidgetData {
  strokes: SketchStroke[];
  revision: number;
  background?: 'paper' | 'grid' | 'blank';
  lastObservedRevision?: number;
  lastExportedPath?: string;
}

export interface InkGroupWidgetData {
  /** Strokes stored in local coordinates relative to layout.x / layout.y */
  strokes: SketchStroke[];
  revision: number;
  label?: string;
  lastObservedRevision?: number;
  lastExportedPath?: string;
}

export type CardVariant = 'note' | 'concept' | 'annotation' | 'summary';

export interface CardWidgetData {
  variant: CardVariant;
  markdown: string;
  anchorWidgetId?: string;
  tags?: string[];
  /** Optional plugin-managed metadata (e.g. masteryStatus / clarifyCount for vault-study) */
  masteryStatus?: 'unread' | 'understood' | 'confused';
  clarifyCount?: number;
  supersededByIds?: string[];
  replacesWidgetId?: string;
}

export interface InteractiveWebWidgetData {
  htmlUrl: string;
  description?: string;
  version: number;
  telemetry?: Record<string, unknown>;
  telemetryUpdatedAt?: string;
  masteryStatus?: 'unread' | 'understood' | 'confused';
  clarifyCount?: number;
  supersededByIds?: string[];
  replacesWidgetId?: string;
}

export interface FilePreviewWidgetData {
  relPath: string;
  absPath?: string;
  language: string;
  content: string;
  totalLines: number;
  startLine?: number;
  endLine?: number;
  highlightLines?: [number, number];
  truncated?: boolean;
  updatedAt?: string;
}

export interface WidgetBase {
  id: string;
  type: WidgetType;
  title: string;
  layout: WidgetLayout;
  createdAt: string;
  updatedAt: string;
  createdBy: 'system' | 'user' | 'ai';
  locked?: boolean;
  collapsed?: boolean;
}

export interface AiChatWidget extends WidgetBase {
  type: 'ai-chat';
  data: AiChatWidgetData;
}

export interface CardWidget extends WidgetBase {
  type: 'card' | 'knowledge-card';
  data: CardWidgetData;
}

export interface InteractiveWebWidget extends WidgetBase {
  type: 'interactive-web';
  data: InteractiveWebWidgetData;
}

export interface InkGroupWidget extends WidgetBase {
  type: 'ink-group';
  data: InkGroupWidgetData;
}

export interface SketchWidget extends WidgetBase {
  type: 'sketch';
  data: SketchWidgetData;
}

export interface FilePreviewWidget extends WidgetBase {
  type: 'file-preview';
  data: FilePreviewWidgetData;
}

export interface PluginWidget<TType extends string = string, TData = Record<string, unknown>>
  extends WidgetBase {
  type: TType;
  data: TData;
}

export type CoreWidget =
  | AiChatWidget
  | CardWidget
  | InteractiveWebWidget
  | InkGroupWidget
  | SketchWidget
  | FilePreviewWidget;

export type Widget = CoreWidget | PluginWidget;

export interface BoardViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface BoardState {
  version: 1;
  boardId: string;
  title?: string;
  agentId?: string;
  sessionId?: string | null;
  cwd?: string;
  permissionMode?: PermissionMode;
  pluginId?: string | null;
  /** Optional legacy/plugin identifiers preserved for existing Vault boards */
  slug?: string;
  nodeId?: string;
  revision: number;
  updatedAt: string;
  viewport: BoardViewport;
  widgets: Widget[];
  /** Plugin-managed board state (e.g. pendingArchive) */
  pluginState?: Record<string, unknown>;
  pendingArchive?: unknown;
}

// ---------------------------------------------------------------------------
// File Browser (Read-only code/file preview scoped to board cwd)
// ---------------------------------------------------------------------------

export interface FileTreeEntry {
  name: string;
  relPath: string;
  kind: 'file' | 'directory';
  size?: number;
  language?: string;
}

export interface FileListResponse {
  cwd: string;
  dir: string;
  entries: FileTreeEntry[];
}

export interface FileReadResponse {
  cwd: string;
  relPath: string;
  absPath: string;
  language: string;
  content: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
}

// ---------------------------------------------------------------------------
// Plugins & Permissions
// ---------------------------------------------------------------------------

export type PluginStatus = 'active' | 'disabled' | 'error';

export interface PluginConfigField {
  key: string;
  label: string;
  placeholder?: string;
  type?: 'text' | 'path';
  defaultFromSourceDir?: boolean;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  navLabel?: string;
  basePath?: string;
  server: string;
  web?: string;
  css?: string;
  configFields?: PluginConfigField[];
}

export interface PluginStateSummary {
  id: string;
  name: string;
  version?: string;
  description: string;
  enabled: boolean;
  status: PluginStatus;
  error?: string;
  config: Record<string, unknown>;
  navLabel?: string;
  basePath?: string;
  sourcePath?: string;
  pluginDir?: string;
  configFields?: PluginConfigField[];
  webEntryUrl?: string;
  cssEntryUrl?: string;
  loadedAt?: number;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string;
}

export interface PermissionRequestEvent {
  requestId: string;
  roomKey: string;
  sessionId: string;
  agentId: string;
  toolName: string;
  title: string;
  description: string;
  command?: string;
  targetPath?: string;
  options: PermissionOption[];
  createdAt: string;
}

export interface PermissionResolveRequest {
  decision: 'allow_once' | 'allow_always' | 'reject';
  optionId?: string;
}

// ---------------------------------------------------------------------------
// API Requests & Responses
// ---------------------------------------------------------------------------

export interface CreateSessionBoardRequest {
  agentId: string;
  cwd: string;
  title?: string;
  permissionMode?: PermissionMode;
}

export interface OpenSessionBoardRequest {
  agentId: string;
  sessionId: string;
  cwd: string;
  title?: string;
}

export interface UpdateBoardRequest {
  expectedRevision?: number;
  title?: string;
  permissionMode?: PermissionMode;
  viewport?: BoardViewport;
  widgets?: Widget[];
}

export interface BoardIntentRequest {
  intent: BoardIntentType;
  text?: string;
  imageBase64?: string;
  imageMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
  sketchWidgetId?: string;
  sketchRevision?: number;
  widgetPrompt?: string;
  /** Extensible fields for plugin intents */
  [key: string]: unknown;
}

export interface BoardIntentResponse {
  ok: boolean;
  turnId: string;
  sessionId: string;
  skipped?: boolean;
  reason?: string;
}

export interface WidgetTelemetryRequest {
  widgetId: string;
  state: Record<string, unknown>;
}

export interface HealthResponse {
  ok: boolean;
  name: string;
  version: string;
  dataDir: string;
  port: number;
  webDistAvailable: boolean;
  agents: Array<{ id: string; name: string; installed: boolean; connected: boolean }>;
  plugins: Array<{ id: string; status: PluginStatus; error?: string }>;
  uptimeSec: number;
}

// ---------------------------------------------------------------------------
// WebSocket Protocol
// ---------------------------------------------------------------------------

export type WsClientMessage =
  | { type: 'subscribe'; roomKey: string }
  | { type: 'unsubscribe'; roomKey: string }
  | { type: 'ping' };

export type WsEvent =
  | { type: 'connected'; serverTime: string }
  | { type: 'pong'; serverTime: string }
  | { type: 'plugins_updated'; plugins: PluginStateSummary[] }
  | {
      type: 'board_patch';
      roomKey: string;
      board: BoardState;
      focusWidgetId?: string;
      highlightWidgetId?: string;
    }
  | {
      type: 'ai_turn_start';
      roomKey: string;
      turnId: string;
      intent: BoardIntentType;
      messageId?: string;
      silent?: boolean;
    }
  | {
      type: 'ai_chunk';
      roomKey: string;
      turnId: string;
      messageId: string;
      delta: string;
      fullText: string;
    }
  | {
      type: 'ai_tool_event';
      roomKey: string;
      turnId: string;
      tool: ToolEventSummary;
    }
  | {
      type: 'ai_turn_end';
      roomKey: string;
      turnId: string;
      messageId?: string;
      stopReason?: string;
      silent?: boolean;
      error?: string;
    }
  | {
      type: 'observe_status';
      roomKey: string;
      state: ObserveState;
      sketchWidgetId?: string;
      revision?: number;
      note?: string;
    }
  | { type: 'permission_request'; roomKey: string; request: PermissionRequestEvent }
  | { type: 'permission_resolved'; roomKey: string; requestId: string; decision: string }
  | {
      type: 'plugin_event';
      pluginId: string;
      roomKey: string;
      eventType: string;
      payload: unknown;
    }
  | { type: 'error'; roomKey?: string; message: string };
