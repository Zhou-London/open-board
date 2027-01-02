export type ThemePreference = 'system' | 'light' | 'dark';
export type LocalePreference = 'system' | 'zh' | 'en';
export type FontSizePreference = 'sm' | 'md' | 'lg' | 'xl';
export type FontFamilyPreference = 'noto-sans' | 'system' | 'wenkai';
export type PermissionMode = 'auto' | 'ask';

export interface OpenBoardSettings {
  autoObserveOnPenIdle: boolean;
  penIdleDelayMs: number;
  penOnly: boolean;
  theme: ThemePreference;
  locale: LocalePreference;
  fontSize: FontSizePreference;
  fontFamily: FontFamilyPreference;
  defaultAgentId: string | null;
  defaultPermissionMode: PermissionMode;
}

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

export type WidgetChrome = 'frame' | 'frameless';
export type WidgetScope = 'builtin' | 'library' | 'board';

export interface WidgetManifest {
  type: string;
  name: string;
  description: string;
  chrome: WidgetChrome;
  defaultSize: { w: number; h: number };
  propsSchema: Record<string, unknown>;
  scope: WidgetScope;
  boardId?: string;
  version: number;
  updatedAt: string;
}

export interface WidgetDefinition extends WidgetManifest {
  code?: string;
}

export interface AppWidgetManifest {
  type: string;
  name: string;
  description: string;
  propsSchema: Record<string, unknown>;
  chrome?: WidgetChrome;
  defaultSize?: { w: number; h: number };
  version?: number;
}

export type CoreWidgetType = 'ai-chat' | 'ink-group' | 'card' | 'file-preview';
export type WidgetType = CoreWidgetType | (string & {});

export type ObserveState = 'idle' | 'watching' | 'seen' | 'annotated';
export type BoardIntentType = 'chat' | 'pen_idle_observe' | (string & {});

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
  kind?: string;
  status: 'running' | 'completed' | 'failed';
  label: string;
  detail?: string;
  output?: string;
  startedAt: string;
  updatedAt: string;
  durationMs?: number;
}

export interface AgentPlanEntry {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
  intent?: BoardIntentType;
  streaming?: boolean;
  thought?: string;
  plan?: AgentPlanEntry[];
  toolEvents?: ToolEventSummary[];
  turnDurationMs?: number;
  attachments?: ChatAttachment[];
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
  points: [number, number, number][];
}

export interface SketchWidgetData {
  strokes: SketchStroke[];
  revision: number;
  background?: 'paper' | 'grid' | 'blank';
  lastObservedRevision?: number;
}

export interface InkGroupWidgetData {
  strokes: SketchStroke[];
  revision: number;
  label?: string;
  lastObservedRevision?: number;
}

export type CardVariant = 'note' | 'concept' | 'annotation' | 'summary';

export interface CardWidgetData {
  variant: CardVariant;
  markdown: string;
  anchorWidgetId?: string;
  tags?: string[];
}

export interface FilePreviewWidgetData {
  relPath: string;
  startLine?: number;
  endLine?: number;
  highlightLines?: [number, number];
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
}

export interface AiChatWidget extends WidgetBase {
  type: 'ai-chat';
  data: AiChatWidgetData;
}

export interface InkGroupWidget extends WidgetBase {
  type: 'ink-group';
  data: InkGroupWidgetData;
}

export interface CardWidget extends WidgetBase {
  type: 'card';
  data: CardWidgetData;
}

export interface FilePreviewWidget extends WidgetBase {
  type: 'file-preview';
  data: FilePreviewWidgetData;
}

export interface CustomWidget<TData = Record<string, unknown>> extends WidgetBase {
  type: string;
  data: TData;
}

export type Widget =
  | AiChatWidget
  | InkGroupWidget
  | CardWidget
  | FilePreviewWidget
  | CustomWidget;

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
  revision: number;
  updatedAt: string;
  viewport: BoardViewport;
  widgets: Widget[];
}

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
  language: string;
  content: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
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
  description?: string;
  command?: string;
  targetPath?: string;
  options: PermissionOption[];
  createdAt: string;
}

export interface PermissionResolveRequest {
  decision: 'allow_once' | 'allow_always' | 'reject';
  optionId?: string;
}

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
  [key: string]: unknown;
}

export interface BoardIntentResponse {
  ok: boolean;
  turnId: string;
  sessionId: string;
  skipped?: boolean;
  reason?: string;
}

export interface PromoteWidgetRequest {
  targetType?: string;
  name?: string;
  description?: string;
  overwrite?: boolean;
}

export interface HealthResponse {
  ok: boolean;
  name: string;
  version: string;
  dataDir: string;
  port: number;
  webDistAvailable: boolean;
  agents: Array<{ id: string; name: string; installed: boolean; connected: boolean }>;
  extensions: string[];
  uptimeSec: number;
}

export type WsClientMessage =
  | { type: 'subscribe'; roomKey: string }
  | { type: 'unsubscribe'; roomKey: string }
  | { type: 'ping' };

export type WsEvent =
  | { type: 'connected'; serverTime: string }
  | { type: 'pong'; serverTime: string }
  | {
      type: 'board_patch';
      roomKey: string;
      board: BoardState;
      focusWidgetId?: string;
      highlightWidgetId?: string;
    }
  | {
      type: 'widget_registry_changed';
      roomKey: string;
      widgetType: string;
      scope: WidgetScope;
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
      type: 'ai_thought_chunk';
      roomKey: string;
      turnId: string;
      messageId: string;
      delta: string;
      fullThought: string;
    }
  | {
      type: 'ai_plan_update';
      roomKey: string;
      turnId: string;
      messageId: string;
      entries: AgentPlanEntry[];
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
      messageId?: string;
      tool: ToolEventSummary;
    }
  | {
      type: 'ai_turn_end';
      roomKey: string;
      turnId: string;
      messageId?: string;
      stopReason?: string;
      durationMs?: number;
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
  | { type: 'error'; roomKey?: string; message: string };
