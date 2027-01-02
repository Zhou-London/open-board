import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  nextZIndex,
  type AiChatWidget,
  type BoardState,
  type BoardViewport,
  type ChatMessage,
  type OpenBoardSettings,
  type PermissionMode,
  type Widget,
} from '../core/index.js';
import type { BoardStorageAdapter } from '../core/extension.js';
import {
  DEFAULT_SETTINGS,
  loadConfigFile,
  normalizeSettings,
  saveConfigFile,
  type OpenBoardConfigFile,
} from './config.js';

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
  widgetCount: number;
  updatedAt: string;
}

interface BoardIndexFile {
  version: 1;
  boards: Record<string, BoardIndexEntry>;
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
}): BoardState {
  const now = new Date().toISOString();
  const aiChat: AiChatWidget = {
    id: 'w-ai-chat',
    type: 'ai-chat',
    title: 'AI 对话',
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
    revision: 0,
    updatedAt: now,
    viewport: { x: 0, y: 0, zoom: 1 },
    widgets: [aiChat],
  };
}

function sanitizePersistedWidgets(widgets: Widget[]): Widget[] {
  return widgets.map((widget) => {
    if (widget.type !== 'file-preview') return widget;
    const raw = (widget.data ?? {}) as Record<string, unknown>;
    const highlight = Array.isArray(raw.highlightLines) && raw.highlightLines.length === 2
      ? ([Number(raw.highlightLines[0]), Number(raw.highlightLines[1])] as [number, number])
      : undefined;
    return {
      ...widget,
      data: {
        relPath: typeof raw.relPath === 'string' ? raw.relPath : '',
        ...(typeof raw.startLine === 'number' ? { startLine: raw.startLine } : {}),
        ...(typeof raw.endLine === 'number' ? { endLine: raw.endLine } : {}),
        ...(highlight ? { highlightLines: highlight } : {}),
      },
    };
  });
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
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

  findAdapter(boardId: string): BoardStorageAdapter | null {
    return this.adapters.find((adapter) => boardId.startsWith(adapter.prefix)) ?? null;
  }

  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.writeLocks.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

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
      // Fresh index on first start
    }
    return {};
  }

  async upsertBoardIndex(board: BoardState): Promise<void> {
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
        widgetCount: board.widgets.length,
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
        widgets: Array.isArray(raw.widgets) ? sanitizePersistedWidgets(raw.widgets) : [],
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
    },
  ): Promise<BoardState> {
    const existing = await this.tryReadBoard(boardId);
    if (existing) return existing;

    const parsed = parseSessionBoardId(boardId);
    const created = createEmptyBoard({
      boardId,
      title: defaults?.title,
      agentId: defaults?.agentId ?? parsed?.agentId,
      sessionId: defaults?.sessionId ?? parsed?.sessionId ?? null,
      cwd: defaults?.cwd,
      permissionMode: defaults?.permissionMode ?? 'auto',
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
        widgets: sanitizePersistedWidgets(nextBoard.widgets),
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
        widgets: sanitizePersistedWidgets(next.widgets),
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
      if (this.findAdapter(boardId)) {
        throw new Error('扩展托管的白板不能通过通用接口删除。');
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
        widgets: sanitizePersistedWidgets(patch.widgets ?? current.widgets),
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
}
