import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AiChatWidget,
  BoardState,
  BoardViewport,
  ChatMessage,
  OpenBoardSettings,
  PermissionMode,
  Widget,
} from '@open-board/core';
import type { BoardStorageAdapter } from '@open-board/core/server';
import {
  DEFAULT_SETTINGS,
  loadConfigFile,
  normalizeSettings,
  saveConfigFile,
  type OpenBoardConfigFile,
  type StoredExternalPluginEntry,
  type StoredPluginConfig,
} from './config.js';

const SAFE_WIDGET_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const GRID_STEP = 8;
const PLACEMENT_MARGIN = 24;

export class RevisionConflictError extends Error {
  readonly currentBoard: BoardState;

  constructor(currentBoard: BoardState) {
    super(`Board revision conflict: server is at revision ${currentBoard.revision}`);
    this.name = 'RevisionConflictError';
    this.currentBoard = currentBoard;
  }
}

export interface BoardIndexEntry {
  boardId: string;
  agentId: string;
  sessionId: string | null;
  cwd: string;
  title: string;
  permissionMode: PermissionMode;
  pluginId: string | null;
  widgetCount: number;
  updatedAt: string;
}

interface BoardIndexFile {
  version: 1;
  boards: Record<string, BoardIndexEntry>;
}

function snap8(v: number): number {
  return Math.round(v / GRID_STEP) * GRID_STEP;
}

function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  margin = PLACEMENT_MARGIN,
): boolean {
  return !(
    a.x + a.w + margin <= b.x ||
    b.x + b.w + margin <= a.x ||
    a.y + a.h + margin <= b.y ||
    b.y + b.h + margin <= a.y
  );
}

export function findNonOverlappingPosition(
  widgets: Widget[],
  w: number,
  h: number,
  anchorWidgetId?: string,
  preferExactAnchor = false,
): { x: number; y: number } {
  const width = Math.max(240, snap8(w));
  const height = Math.max(160, snap8(h));
  const activeBoxes = widgets
    .filter((item) => !item.layout.minimized && !item.collapsed)
    .map((item) => ({
      id: item.id,
      x: item.layout.x,
      y: item.layout.y,
      w: item.layout.w,
      h: item.layout.h,
    }));

  const fits = (x: number, y: number): boolean => {
    if (x < 24 || y < 24) return false;
    const candidate = { x, y, w: width, h: height };
    return !activeBoxes.some((box) => rectsOverlap(candidate, box));
  };

  if (anchorWidgetId) {
    const anchorWidget = widgets.find((item) => item.id === anchorWidgetId);
    if (anchorWidget) {
      const anchor = anchorWidget.layout;
      const adjacentCandidates: Array<{ x: number; y: number }> = [];
      if (preferExactAnchor) {
        adjacentCandidates.push({ x: snap8(anchor.x), y: snap8(anchor.y) });
      }
      adjacentCandidates.push(
        { x: snap8(anchor.x + anchor.w + PLACEMENT_MARGIN), y: snap8(anchor.y) },
        { x: snap8(anchor.x), y: snap8(anchor.y + anchor.h + PLACEMENT_MARGIN) },
        { x: snap8(anchor.x - width - PLACEMENT_MARGIN), y: snap8(anchor.y) },
        { x: snap8(anchor.x), y: snap8(anchor.y - height - PLACEMENT_MARGIN) },
      );
      for (const pos of adjacentCandidates) {
        if (fits(pos.x, pos.y)) return pos;
      }
    }
  }

  const startX = 448;
  const maxX = 1120;
  const maxY = 4096;
  for (let y = 24; y <= maxY; y += 32) {
    for (let x = startX; x <= maxX; x += 32) {
      const sx = snap8(x);
      const sy = snap8(y);
      if (fits(sx, sy)) return { x: sx, y: sy };
    }
  }

  const maxBottom = activeBoxes.reduce((acc, b) => Math.max(acc, b.y + b.h), 24);
  return { x: startX, y: snap8(maxBottom + PLACEMENT_MARGIN) };
}

export function nextZIndex(widgets: Widget[]): number {
  return widgets.reduce((max, w) => Math.max(max, w.layout.z ?? 0), 0) + 1;
}

export function encodeBoardFolderName(boardId: string): string {
  const clean = boardId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const hash = crypto.createHash('sha256').update(boardId).digest('hex').slice(0, 12);
  return `${clean || 'board'}_${hash}`;
}

export function makeSessionBoardId(agentId: string, sessionId: string): string {
  return `s:${agentId}:${sessionId}`;
}

export function parseSessionBoardId(
  boardId: string,
): { agentId: string; sessionId: string } | null {
  if (!boardId.startsWith('s:')) return null;
  const rest = boardId.slice(2);
  const idx = rest.indexOf(':');
  if (idx <= 0 || idx === rest.length - 1) return null;
  return {
    agentId: rest.slice(0, idx),
    sessionId: rest.slice(idx + 1),
  };
}

export function createEmptyBoard(params: {
  boardId: string;
  title?: string;
  agentId?: string;
  sessionId?: string | null;
  cwd?: string;
  permissionMode?: PermissionMode;
  pluginId?: string | null;
  chatTitle?: string;
}): BoardState {
  const now = new Date().toISOString();
  const aiChat: AiChatWidget = {
    id: 'w-ai-chat',
    type: 'ai-chat',
    title: params.chatTitle || 'AI 对话',
    layout: { x: 24, y: 24, w: 400, h: 624, z: 1 },
    createdAt: now,
    updatedAt: now,
    createdBy: 'system',
    data: {
      messages: [],
      observeEnabled: true,
      observeState: 'idle',
      activeTurnId: null,
    },
  };

  return {
    version: 1,
    boardId: params.boardId,
    title: params.title || '新白板会话',
    agentId: params.agentId,
    sessionId: params.sessionId ?? null,
    cwd: params.cwd,
    permissionMode: params.permissionMode ?? 'auto',
    pluginId: params.pluginId ?? null,
    revision: 0,
    updatedAt: now,
    viewport: { x: 0, y: 0, zoom: 1 },
    widgets: [aiChat],
  };
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
  await fs.rename(tmp, filePath);
}

async function atomicWriteText(filePath: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, text, 'utf-8');
  await fs.rename(tmp, filePath);
}

export class BoardStore {
  readonly dataDir: string;
  private readonly adapters: BoardStorageAdapter[] = [];
  private readonly writeLocks = new Map<string, Promise<unknown>>();
  private configCache: OpenBoardConfigFile | null = null;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  registerAdapter(adapter: BoardStorageAdapter): void {
    const idx = this.adapters.findIndex((a) => a.prefix === adapter.prefix);
    if (idx >= 0) this.adapters[idx] = adapter;
    else this.adapters.push(adapter);
  }

  unregisterAdapter(prefix: string): void {
    const idx = this.adapters.findIndex((a) => a.prefix === prefix);
    if (idx >= 0) this.adapters.splice(idx, 1);
  }

  findAdapter(boardId: string): BoardStorageAdapter | null {
    for (const adapter of this.adapters) {
      if (boardId.startsWith(adapter.prefix)) return adapter;
    }
    return null;
  }

  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => undefined,
      () => undefined,
    );
    this.writeLocks.set(key, cleanup);
    return next;
  }

  // -------------------------------------------------------------------------
  // Config / Settings / Plugins
  // -------------------------------------------------------------------------

  async loadConfig(): Promise<OpenBoardConfigFile> {
    if (!this.configCache) {
      this.configCache = await loadConfigFile(this.dataDir);
    }
    return this.configCache;
  }

  async loadSettings(): Promise<OpenBoardSettings> {
    const cfg = await this.loadConfig();
    return normalizeSettings(cfg.settings, DEFAULT_SETTINGS);
  }

  async saveSettings(patch: Partial<OpenBoardSettings>): Promise<OpenBoardSettings> {
    return this.withLock('config', async () => {
      const cfg = await this.loadConfig();
      const nextSettings = normalizeSettings(patch, cfg.settings);
      cfg.settings = nextSettings;
      await saveConfigFile(this.dataDir, cfg);
      this.configCache = cfg;
      return nextSettings;
    });
  }

  async getPluginConfig(pluginId: string): Promise<StoredPluginConfig> {
    const cfg = await this.loadConfig();
    return cfg.plugins[pluginId] ?? { enabled: false, config: {} };
  }

  async savePluginConfig(
    pluginId: string,
    next: StoredPluginConfig,
  ): Promise<StoredPluginConfig> {
    return this.withLock('config', async () => {
      const cfg = await this.loadConfig();
      cfg.plugins[pluginId] = next;
      await saveConfigFile(this.dataDir, cfg);
      this.configCache = cfg;
      return next;
    });
  }

  async listExternalPlugins(): Promise<StoredExternalPluginEntry[]> {
    const cfg = await this.loadConfig();
    return cfg.externalPlugins.map((item) => ({
      ...item,
      config: { ...item.config },
    }));
  }

  async upsertExternalPlugin(entry: StoredExternalPluginEntry): Promise<StoredExternalPluginEntry[]> {
    return this.withLock('config', async () => {
      const cfg = await this.loadConfig();
      const normalizedPath = path.resolve(entry.sourcePath);
      const clean: StoredExternalPluginEntry = {
        id: entry.id,
        sourcePath: normalizedPath,
        enabled: Boolean(entry.enabled),
        config: { ...entry.config },
      };
      const idx = cfg.externalPlugins.findIndex(
        (item) =>
          (clean.id && item.id === clean.id) || path.resolve(item.sourcePath) === normalizedPath,
      );
      if (idx >= 0) cfg.externalPlugins[idx] = clean;
      else cfg.externalPlugins.push(clean);
      await saveConfigFile(this.dataDir, cfg);
      this.configCache = cfg;
      return cfg.externalPlugins;
    });
  }

  async removeExternalPlugin(pluginId: string, sourcePath?: string): Promise<void> {
    await this.withLock('config', async () => {
      const cfg = await this.loadConfig();
      const norm = sourcePath ? path.resolve(sourcePath) : null;
      cfg.externalPlugins = cfg.externalPlugins.filter(
        (item) => item.id !== pluginId && (!norm || path.resolve(item.sourcePath) !== norm),
      );
      await saveConfigFile(this.dataDir, cfg);
      this.configCache = cfg;
    });
  }

  // -------------------------------------------------------------------------
  // Board Index (fast lookup of local boards per agent/session)
  // -------------------------------------------------------------------------

  private indexPath(): string {
    return path.join(this.dataDir, 'boards-index.json');
  }

  async loadBoardIndex(): Promise<Record<string, BoardIndexEntry>> {
    try {
      const raw = JSON.parse(await fs.readFile(this.indexPath(), 'utf-8')) as BoardIndexFile;
      if (raw && typeof raw.boards === 'object' && raw.boards !== null) {
        return raw.boards;
      }
    } catch {
      // fresh index
    }
    return {};
  }

  async upsertBoardIndex(board: BoardState): Promise<void> {
    if (board.pluginId) return; // Plugin boards are managed by their own plugin UI
    await this.withLock('boards-index', async () => {
      const boards = await this.loadBoardIndex();
      const parsed = parseSessionBoardId(board.boardId);
      boards[board.boardId] = {
        boardId: board.boardId,
        agentId: board.agentId || parsed?.agentId || 'agy',
        sessionId: board.sessionId ?? parsed?.sessionId ?? null,
        cwd: board.cwd || process.cwd(),
        title: board.title || '白板会话',
        permissionMode: board.permissionMode ?? 'auto',
        pluginId: board.pluginId ?? null,
        widgetCount: board.widgets.filter((w) => !w.collapsed).length,
        updatedAt: board.updatedAt || new Date().toISOString(),
      };
      await atomicWriteJson(this.indexPath(), { version: 1, boards } satisfies BoardIndexFile);
    });
  }

  async removeBoardFromIndex(boardId: string): Promise<void> {
    await this.withLock('boards-index', async () => {
      const boards = await this.loadBoardIndex();
      if (boardId in boards) {
        delete boards[boardId];
        await atomicWriteJson(this.indexPath(), { version: 1, boards } satisfies BoardIndexFile);
      }
    });
  }

  // -------------------------------------------------------------------------
  // Board Directory Resolution & CRUD
  // -------------------------------------------------------------------------

  async resolveBoardDir(boardId: string): Promise<string> {
    const adapter = this.findAdapter(boardId);
    if (adapter) {
      const custom = await adapter.resolveBoardDir(boardId);
      if (custom) return custom;
    }
    return path.join(this.dataDir, 'boards', encodeBoardFolderName(boardId));
  }

  async resolveBoardCwd(boardId: string, board?: BoardState): Promise<string> {
    const adapter = this.findAdapter(boardId);
    if (adapter?.resolveBoardCwd) {
      const custom = await adapter.resolveBoardCwd(boardId);
      if (custom) return custom;
    }
    if (board?.cwd) return board.cwd;
    const loaded = await this.tryReadBoard(boardId);
    if (loaded?.cwd) return loaded.cwd;
    return process.cwd();
  }

  buildWidgetHtmlUrl(boardId: string, widgetId: string): string {
    const adapter = this.findAdapter(boardId);
    if (adapter?.buildWidgetHtmlUrl) {
      return adapter.buildWidgetHtmlUrl(boardId, widgetId);
    }
    return `/api/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(widgetId)}/html`;
  }

  async hasBoard(boardId: string): Promise<boolean> {
    try {
      const dir = await this.resolveBoardDir(boardId);
      await fs.access(path.join(dir, 'board.json'));
      return true;
    } catch {
      return false;
    }
  }

  async tryReadBoard(boardId: string): Promise<BoardState | null> {
    try {
      const dir = await this.resolveBoardDir(boardId);
      const raw = JSON.parse(await fs.readFile(path.join(dir, 'board.json'), 'utf-8')) as BoardState;
      const normalized: BoardState = {
        ...raw,
        version: 1,
        boardId: raw.boardId || boardId,
        permissionMode: raw.permissionMode === 'ask' ? 'ask' : 'auto',
        widgets: Array.isArray(raw.widgets) ? raw.widgets : [],
        viewport: raw.viewport ?? { x: 0, y: 0, zoom: 1 },
      };
      const adapter = this.findAdapter(boardId);
      if (adapter?.normalizeLoadedBoard) {
        return await adapter.normalizeLoadedBoard(boardId, normalized);
      }
      return normalized;
    } catch {
      return null;
    }
  }

  async loadBoard(
    boardId: string,
    defaults?: {
      title?: string;
      agentId?: string;
      sessionId?: string | null;
      cwd?: string;
      permissionMode?: PermissionMode;
      pluginId?: string | null;
    },
  ): Promise<BoardState> {
    const existing = await this.tryReadBoard(boardId);
    if (existing) {
      return existing;
    }
    const parsed = parseSessionBoardId(boardId);
    const created = createEmptyBoard({
      boardId,
      title: defaults?.title,
      agentId: defaults?.agentId ?? parsed?.agentId,
      sessionId: defaults?.sessionId ?? parsed?.sessionId ?? null,
      cwd: defaults?.cwd,
      permissionMode: defaults?.permissionMode ?? 'auto',
      pluginId: defaults?.pluginId ?? null,
    });
    const adapter = this.findAdapter(boardId);
    if (adapter?.normalizeLoadedBoard) {
      return await adapter.normalizeLoadedBoard(boardId, created);
    }
    return created;
  }

  async saveBoard(
    boardId: string,
    nextBoard: BoardState,
    expectedRevision?: number,
  ): Promise<BoardState> {
    return this.withLock(`board:${boardId}`, async () => {
      const current = await this.tryReadBoard(boardId);
      const currentRev = current?.revision ?? 0;
      if (expectedRevision !== undefined && expectedRevision !== currentRev) {
        throw new RevisionConflictError(current ?? nextBoard);
      }
      const dir = await this.resolveBoardDir(boardId);
      const saved: BoardState = {
        ...nextBoard,
        version: 1,
        boardId,
        revision: currentRev + 1,
        updatedAt: new Date().toISOString(),
      };
      await atomicWriteJson(path.join(dir, 'board.json'), saved);
      await this.upsertBoardIndex(saved);
      return saved;
    });
  }

  async mutateBoard(
    boardId: string,
    mutator: (board: BoardState) => BoardState | Promise<BoardState>,
    defaults?: Parameters<BoardStore['loadBoard']>[1],
  ): Promise<BoardState> {
    return this.withLock(`board:${boardId}`, async () => {
      const current = await this.loadBoard(boardId, defaults);
      const next = await mutator(current);
      const dir = await this.resolveBoardDir(boardId);
      const saved: BoardState = {
        ...next,
        version: 1,
        boardId,
        revision: (current.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await atomicWriteJson(path.join(dir, 'board.json'), saved);
      await this.upsertBoardIndex(saved);
      return saved;
    });
  }

  async deleteBoard(boardId: string): Promise<void> {
    await this.withLock(`board:${boardId}`, async () => {
      const adapter = this.findAdapter(boardId);
      if (adapter) {
        throw new Error('Plugin-managed boards cannot be deleted via generic board endpoint.');
      }
      const dir = await this.resolveBoardDir(boardId);
      await fs.rm(dir, { recursive: true, force: true });
      await this.removeBoardFromIndex(boardId);
    });
  }

  async updateViewportAndWidgets(
    boardId: string,
    patch: {
      expectedRevision?: number;
      title?: string;
      permissionMode?: PermissionMode;
      viewport?: BoardViewport;
      widgets?: Widget[];
    },
  ): Promise<BoardState> {
    return this.withLock(`board:${boardId}`, async () => {
      const current = await this.loadBoard(boardId);
      if (
        patch.expectedRevision !== undefined &&
        patch.expectedRevision !== current.revision
      ) {
        throw new RevisionConflictError(current);
      }
      const dir = await this.resolveBoardDir(boardId);
      const saved: BoardState = {
        ...current,
        title: patch.title !== undefined ? patch.title : current.title,
        permissionMode:
          patch.permissionMode === 'auto' || patch.permissionMode === 'ask'
            ? patch.permissionMode
            : current.permissionMode,
        viewport: patch.viewport ?? current.viewport,
        widgets: patch.widgets ?? current.widgets,
        revision: (current.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await atomicWriteJson(path.join(dir, 'board.json'), saved);
      await this.upsertBoardIndex(saved);
      return saved;
    });
  }

  async appendChatMessage(
    boardId: string,
    message: ChatMessage,
    defaults?: Parameters<BoardStore['loadBoard']>[1],
  ): Promise<BoardState> {
    return this.mutateBoard(
      boardId,
      (board) => {
        const now = new Date().toISOString();
        let hasChat = false;
        const widgets = board.widgets.map((w) => {
          if (w.type !== 'ai-chat') return w;
          hasChat = true;
          const chat = w as AiChatWidget;
          const exists = chat.data.messages.some((m) => m.id === message.id);
          const nextMessages = exists
            ? chat.data.messages.map((m) => (m.id === message.id ? message : m))
            : [...chat.data.messages, message];
          return {
            ...chat,
            updatedAt: now,
            data: {
              ...chat.data,
              messages: nextMessages,
            },
          };
        });
        if (!hasChat) {
          widgets.unshift({
            id: 'w-ai-chat',
            type: 'ai-chat',
            title: 'AI 对话',
            layout: { x: 24, y: 24, w: 400, h: 624, z: nextZIndex(widgets) },
            createdAt: now,
            updatedAt: now,
            createdBy: 'system',
            data: {
              messages: [message],
              observeEnabled: true,
              observeState: 'idle',
              activeTurnId: null,
            },
          });
        }
        return { ...board, widgets };
      },
      defaults,
    );
  }

  async upsertWidget(boardId: string, widget: Widget): Promise<BoardState> {
    return this.mutateBoard(boardId, (board) => {
      const idx = board.widgets.findIndex((w) => w.id === widget.id);
      const widgets =
        idx >= 0
          ? board.widgets.map((w, i) => (i === idx ? widget : w))
          : [...board.widgets, widget];
      return { ...board, widgets };
    });
  }

  async saveWidgetHtml(boardId: string, widgetId: string, html: string): Promise<string> {
    if (!SAFE_WIDGET_ID_RE.test(widgetId)) {
      throw new Error(`Invalid widgetId: ${widgetId}`);
    }
    const dir = await this.resolveBoardDir(boardId);
    const filePath = path.join(dir, 'widgets', `${widgetId}.html`);
    await atomicWriteText(filePath, html);
    return filePath;
  }

  async readWidgetHtml(boardId: string, widgetId: string): Promise<string | null> {
    if (!SAFE_WIDGET_ID_RE.test(widgetId)) return null;
    try {
      const dir = await this.resolveBoardDir(boardId);
      return await fs.readFile(path.join(dir, 'widgets', `${widgetId}.html`), 'utf-8');
    } catch {
      return null;
    }
  }
}
