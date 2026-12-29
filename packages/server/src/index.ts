import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AcpSessionSummary,
  AgentSessionsResponse,
  BoardIntentRequest,
  BoardState,
  CreateSessionBoardRequest,
  HealthResponse,
  OpenBoardSettings,
  OpenSessionBoardRequest,
  PermissionMode,
  PermissionResolveRequest,
  ProjectSessionGroup,
  UpdateBoardRequest,
  WidgetTelemetryRequest,
  WsClientMessage,
  WsEvent,
} from '@open-board/core';
import type { ServerBoardPlugin } from '@open-board/core/server';
import { AcpRuntime, type AcpContentBlock } from './acp-runtime.js';
import {
  BoardStore,
  RevisionConflictError,
  makeSessionBoardId,
  parseSessionBoardId,
} from './board-store.js';
import { mergeAgentProfiles, resolveDataDir } from './config.js';
import { listWorkspaceFiles, readWorkspaceFile } from './file-browser.js';
import { OpenBoardMcpServer } from './mcp-server.js';
import { PluginHost } from './plugin-host.js';
import { buildBoardTurnPrompt, buildDefaultBoardSystemPrompt } from './prompts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

const WIDGET_THEME_STYLE = `<style data-open-board-bridge="theme">:root,[data-theme="light"]{color-scheme:light;--background:oklch(0.9702 0 0);--foreground:oklch(0.2103 0.0059 285.89);--surface:#ffffff;--surface-secondary:oklch(0.9524 0.0013 286.37);--surface-tertiary:oklch(0.9373 0.0013 286.37);--muted:oklch(0.5517 0.0138 285.94);--border:oklch(90% 0.004 286.32);--separator:oklch(92% 0.004 286.32);--accent:oklch(0.6204 0.195 253.83);--accent-foreground:#fdfdfd;--accent-soft:color-mix(in oklab,var(--accent) 15%,transparent);--success:oklch(0.7329 0.1935 150.81);--warning:oklch(0.7819 0.1585 72.33);--danger:oklch(0.6532 0.2328 25.74);}html.dark,[data-theme="dark"]{color-scheme:dark;--background:oklch(12% 0.005 285.823);--foreground:#fdfdfd;--surface:oklch(0.2103 0.0059 285.89);--surface-secondary:oklch(0.257 0.0037 286.14);--surface-tertiary:oklch(0.2721 0.0024 247.91);--muted:oklch(70.5% 0.015 286.067);--border:oklch(28% 0.006 286.033);--separator:oklch(25% 0.006 286.033);--accent:oklch(0.6204 0.195 253.83);--accent-foreground:#fdfdfd;--accent-soft:color-mix(in oklab,var(--accent) 16%,transparent);--success:oklch(0.7329 0.1935 150.81);--warning:oklch(0.8203 0.1388 76.34);--danger:oklch(0.594 0.1967 24.63);}</style>`;

const WIDGET_BRIDGE_SCRIPT =
  '<script data-open-board-bridge="escape">(function(){if(window.__obBridge)return;window.__obBridge=true;function applyTheme(t){if(t!=="dark"&&t!=="light")return;document.documentElement.classList.toggle("dark",t==="dark");document.documentElement.classList.toggle("light",t==="light");document.documentElement.setAttribute("data-theme",t);}try{var p=new URLSearchParams(window.location.search).get("theme");if(p==="dark"||p==="light")applyTheme(p);}catch(_){}window.addEventListener("message",function(ev){if(ev.data&&(ev.data.type==="open-board:theme"||ev.data.type==="studio:theme")){applyTheme(ev.data.theme);}});window.addEventListener("keydown",function(e){if(e.key==="Escape"||e.keyCode===27){try{window.parent.postMessage({type:"studio:escape"},"*");}catch(_){}}},true);})();</script>';

function injectWidgetBridge(html: string): string {
  let out = html;
  if (!out.includes('data-open-board-bridge="theme"')) {
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, (m) => `${WIDGET_THEME_STYLE}${m}`);
    } else if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head[^>]*>/i, (m) => `${m}${WIDGET_THEME_STYLE}`);
    } else {
      out = `${WIDGET_THEME_STYLE}\n${out}`;
    }
  }
  if (!out.includes('data-open-board-bridge="escape"')) {
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, (m) => `${WIDGET_BRIDGE_SCRIPT}${m}`);
    } else if (/<\/html>/i.test(out)) {
      out = out.replace(/<\/html>/i, (m) => `${WIDGET_BRIDGE_SCRIPT}${m}`);
    } else {
      out = `${out}\n${WIDGET_BRIDGE_SCRIPT}`;
    }
  }
  return out;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function sendError(
  res: ServerResponse,
  status: number,
  message: string,
  extra?: Record<string, unknown>,
): void {
  sendJson(res, status, { error: message, ...(extra ?? {}) });
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 20 * 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function stripBase64Prefix(raw: string): string {
  const idx = raw.indexOf(',');
  return raw.startsWith('data:') && idx !== -1 ? raw.slice(idx + 1) : raw;
}

function resolveDefaultWebDistDir(): string {
  if (process.env.OPEN_BOARD_WEB_DIST) {
    return path.resolve(process.env.OPEN_BOARD_WEB_DIST);
  }
  // packages/server/dist/src -> packages/web/dist
  return path.resolve(__dirname, '../../../web/dist');
}

export interface StartOpenBoardServerOptions {
  dataDir?: string;
  host?: string;
  port?: number;
  webDistDir?: string;
  plugins?: ServerBoardPlugin[];
}

export interface OpenBoardServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  host: string;
  port: number;
  dataDir: string;
  store: BoardStore;
  acpRuntime: AcpRuntime;
  mcpServer: OpenBoardMcpServer;
  pluginHost: PluginHost;
  close: () => Promise<void>;
}

export async function startOpenBoardServer(
  options: StartOpenBoardServerOptions = {},
): Promise<OpenBoardServerHandle> {
  const dataDir = resolveDataDir(options.dataDir);
  const host = options.host ?? process.env.OPEN_BOARD_HOST ?? '127.0.0.1';
  const configuredPort = options.port ?? Number(process.env.OPEN_BOARD_PORT || 4450);
  const webDistDir = options.webDistDir ? path.resolve(options.webDistDir) : resolveDefaultWebDistDir();
  const startedAt = Date.now();

  const store = new BoardStore(dataDir);
  const cfg = await store.loadConfig();

  // WebSocket rooms
  const roomClients = new Map<string, Set<WebSocket>>();
  const allClients = new Set<WebSocket>();

  const broadcast = (roomKey: string, event: WsEvent) => {
    const payload = JSON.stringify(event);
    const targets = roomKey === 'global' ? allClients : roomClients.get(roomKey);
    if (!targets) return;
    for (const ws of targets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  };

  const broadcastAll = (event: WsEvent) => {
    const payload = JSON.stringify(event);
    for (const ws of allClients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  };

  let boundPort = configuredPort;
  const getMcpUrl = () => {
    const connectHost = host === '0.0.0.0' ? '127.0.0.1' : host;
    return `http://${connectHost}:${boundPort}/mcp`;
  };

  const mcpServer = new OpenBoardMcpServer({ store, broadcast });

  // Forward-declared pluginHost reference for permission hooks
  let pluginHostRef: PluginHost | null = null;

  const acpRuntime = new AcpRuntime({
    profiles: mergeAgentProfiles(cfg.agents),
    getMcpUrl,
    getPermissionHooks: () => pluginHostRef?.getActivePermissionHooks() ?? [],
    onPermissionRequest: (request) => {
      broadcast(request.roomKey, {
        type: 'permission_request',
        roomKey: request.roomKey,
        request,
      });
    },
    onPermissionResolved: (roomKey, requestId, decision) => {
      broadcast(roomKey, {
        type: 'permission_resolved',
        roomKey,
        requestId,
        decision,
      });
    },
  });

  // Track which sessions already received our system prompt instruction envelope
  const promptedSessions = new Set<string>();

  async function runBoardTurn(params: {
    boardId: string;
    agentId?: string;
    cwd?: string;
    sessionId?: string | null;
    intent: BoardIntentRequest;
    promptText?: string;
    systemPromptAppend?: string;
    fastLowEffort?: boolean;
    silent?: boolean;
    skipUserMessage?: boolean;
    userDisplayText?: string;
    imageBase64?: string;
    imageMimeType?: string;
    audioBase64?: string;
    audioMimeType?: string;
  }): Promise<{ turnId: string; sessionId: string; skipped?: boolean; reason?: string }> {
    const board = await store.loadBoard(params.boardId);
    const settings = await store.loadSettings();
    const agentId =
      params.agentId ||
      board.agentId ||
      acpRuntime.getDefaultAgentId(settings.defaultAgentId);
    const conn = acpRuntime.getConnection(agentId);
    const cwd = params.cwd || (await store.resolveBoardCwd(params.boardId, board));
    const permissionMode: PermissionMode =
      board.permissionMode ?? settings.defaultPermissionMode ?? 'auto';
    const isSilent = Boolean(params.silent);

    if (isSilent && conn.isRoomBusy(params.boardId)) {
      return {
        turnId: `skip_${Date.now()}`,
        sessionId: params.sessionId ?? board.sessionId ?? '',
        skipped: true,
        reason: 'room_busy',
      };
    }

    const extraPluginPrompts = pluginHostRef
      ? await pluginHostRef.collectExtraPrompts({ board, intent: params.intent })
      : [];
    const combinedSystemAppend = [
      buildDefaultBoardSystemPrompt(board),
      params.systemPromptAppend ?? '',
      ...extraPluginPrompts,
    ]
      .filter((s) => s.trim())
      .join('\n\n');

    const sessionId = await conn.ensureSession({
      existingSessionId: params.sessionId ?? board.sessionId ?? null,
      cwd,
      permissionMode,
      systemPromptAppend: combinedSystemAppend,
    });

    conn.bindSessionMeta(sessionId, {
      boardId: params.boardId,
      roomKey: params.boardId,
      cwd,
      permissionMode,
    });

    // Save bound sessionId/agentId/cwd onto board
    if (board.sessionId !== sessionId || board.agentId !== agentId || board.cwd !== cwd) {
      await store.mutateBoard(params.boardId, (curr) => ({
        ...curr,
        agentId,
        sessionId,
        cwd,
        permissionMode,
      }));
    }

    const turnId = `turn_${crypto.randomBytes(5).toString('hex')}`;
    const assistantMsgId = `msg_ai_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();

    if (!isSilent && !params.skipUserMessage) {
      const displayText =
        params.userDisplayText ??
        (params.intent.text?.trim() || (params.audioBase64 ? '（语音消息）' : ''));
      if (displayText) {
        const updatedWithUser = await store.appendChatMessage(params.boardId, {
          id: `msg_u_${crypto.randomBytes(5).toString('hex')}`,
          role: 'user',
          text: displayText,
          createdAt: now,
          intent: params.intent.intent,
        });
        broadcast(params.boardId, {
          type: 'board_patch',
          roomKey: params.boardId,
          board: updatedWithUser,
        });
      }
    }

    const firstPromptInSession = !promptedSessions.has(sessionId);
    promptedSessions.add(sessionId);

    const promptText =
      params.promptText ||
      buildBoardTurnPrompt({
        board,
        intent: params.intent,
        extraPluginPrompt: extraPluginPrompts.join('\n\n') || null,
        includeSystemInstructions: firstPromptInSession && !conn.getSnapshot().capabilities?.systemPromptAppend,
      });

    const blocks: AcpContentBlock[] = [{ type: 'text', text: promptText }];
    if (params.imageBase64) {
      blocks.push({
        type: 'image',
        mimeType: params.imageMimeType || 'image/png',
        data: stripBase64Prefix(params.imageBase64),
      });
    }
    if (params.audioBase64) {
      blocks.push({
        type: 'audio',
        mimeType: params.audioMimeType || 'audio/webm',
        data: stripBase64Prefix(params.audioBase64),
      });
    }

    if (isSilent && params.intent.intent === 'pen_idle_observe') {
      broadcast(params.boardId, {
        type: 'observe_status',
        roomKey: params.boardId,
        state: 'watching',
        sketchWidgetId: params.intent.sketchWidgetId,
        revision: params.intent.sketchRevision,
      });
    }

    broadcast(params.boardId, {
      type: 'ai_turn_start',
      roomKey: params.boardId,
      turnId,
      intent: params.intent.intent,
      messageId: assistantMsgId,
      silent: isSilent,
    });

    // Fire asynchronously so HTTP endpoint returns immediately while WS streams
    void (async () => {
      const toolEvents: Array<{
        id: string;
        name: string;
        status: 'running' | 'completed' | 'failed';
        label: string;
        updatedAt: string;
      }> = [];

      try {
        const result = await conn.runPrompt({
          sessionId,
          roomKey: params.boardId,
          turnId,
          blocks,
          fastLowEffort: Boolean(params.fastLowEffort),
          silent: isSilent,
          handlers: {
            onChunk: (delta, fullText) => {
              if (isSilent) return;
              broadcast(params.boardId, {
                type: 'ai_chunk',
                roomKey: params.boardId,
                turnId,
                messageId: assistantMsgId,
                delta,
                fullText,
              });
            },
            onToolEvent: (tool) => {
              const idx = toolEvents.findIndex((t) => t.id === tool.id);
              if (idx >= 0) toolEvents[idx] = tool;
              else toolEvents.push(tool);
              broadcast(params.boardId, {
                type: 'ai_tool_event',
                roomKey: params.boardId,
                turnId,
                tool,
              });
            },
          },
        });

        const finalText = result.text.trim();
        const isSilentOk = isSilent && (finalText === '[SILENT_OK]' || finalText === '');

        if (isSilent && params.intent.intent === 'pen_idle_observe') {
          const annotated = toolEvents.some(
            (t) =>
              t.name.includes('upsert_card') || t.name.includes('upsert_knowledge_card'),
          );
          broadcast(params.boardId, {
            type: 'observe_status',
            roomKey: params.boardId,
            state: annotated ? 'annotated' : 'seen',
            sketchWidgetId: params.intent.sketchWidgetId,
            revision: params.intent.sketchRevision,
          });
        }

        if (!isSilentOk && finalText) {
          const savedBoard = await store.appendChatMessage(params.boardId, {
            id: assistantMsgId,
            role: 'assistant',
            text: finalText,
            createdAt: new Date().toISOString(),
            intent: params.intent.intent,
            streaming: false,
            toolEvents: toolEvents.length > 0 ? toolEvents : undefined,
          });
          broadcast(params.boardId, {
            type: 'board_patch',
            roomKey: params.boardId,
            board: savedBoard,
          });
        }

        broadcast(params.boardId, {
          type: 'ai_turn_end',
          roomKey: params.boardId,
          turnId,
          messageId: assistantMsgId,
          stopReason: result.stopReason,
          silent: isSilent,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (isSilent && params.intent.intent === 'pen_idle_observe') {
          broadcast(params.boardId, {
            type: 'observe_status',
            roomKey: params.boardId,
            state: 'idle',
            sketchWidgetId: params.intent.sketchWidgetId,
            revision: params.intent.sketchRevision,
          });
        }
        broadcast(params.boardId, {
          type: 'ai_turn_end',
          roomKey: params.boardId,
          turnId,
          messageId: assistantMsgId,
          silent: isSilent,
          error: message,
        });
      }
    })();

    return { turnId, sessionId };
  }

  async function runStatelessPrompt(params: {
    agentId?: string;
    cwd: string;
    promptText: string;
    imageBase64?: string;
    imageMimeType?: string;
    fastLowEffort?: boolean;
  }): Promise<{ text: string; sessionId: string }> {
    const settings = await store.loadSettings();
    const agentId = params.agentId || acpRuntime.getDefaultAgentId(settings.defaultAgentId);
    const conn = acpRuntime.getConnection(agentId);
    const sessionId = await conn.createSession({ cwd: params.cwd, permissionMode: 'auto' });
    const blocks: AcpContentBlock[] = [{ type: 'text', text: params.promptText }];
    if (params.imageBase64) {
      blocks.push({
        type: 'image',
        mimeType: params.imageMimeType || 'image/png',
        data: stripBase64Prefix(params.imageBase64),
      });
    }
    const res = await conn.runPrompt({
      sessionId,
      roomKey: `stateless:${sessionId}`,
      turnId: `stateless_${Date.now()}`,
      blocks,
      fastLowEffort: params.fastLowEffort ?? true,
      silent: true,
    });
    return { text: res.text.trim(), sessionId };
  }

  const pluginHost = new PluginHost({
    store,
    mcpServer,
    createBaseApi: (registrations) => ({
      dataDir,
      get mcpBaseUrl() {
        return getMcpUrl();
      },
      broadcast,
      broadcastAll,
      loadBoard: (boardId) => store.loadBoard(boardId),
      saveBoard: (boardId, board) => store.saveBoard(boardId, board),
      upsertWidget: async (boardId, widget, focus = true, highlight = true) => {
        const saved = await store.upsertWidget(boardId, widget);
        broadcast(boardId, {
          type: 'board_patch',
          roomKey: boardId,
          board: saved,
          focusWidgetId: focus ? widget.id : undefined,
          highlightWidgetId: highlight ? widget.id : undefined,
        });
        return saved;
      },
      saveWidgetHtml: (boardId, widgetId, html) => store.saveWidgetHtml(boardId, widgetId, html),
      getBoardCwd: (boardId) => store.resolveBoardCwd(boardId),
      getDefaultAgentId: () => acpRuntime.getDefaultAgentId(cfg.settings.defaultAgentId),
      runBoardTurn,
      runStatelessPrompt,
      ...registrations,
    }),
  });
  pluginHostRef = pluginHost;

  // Register optional in-process plugins (default: none — external plugins load dynamically from config)
  for (const plugin of options.plugins ?? []) {
    pluginHost.register(plugin);
  }
  await pluginHost.bootAll();

  // Helper: list sessions for an ACP agent grouped by project cwd
  async function getAgentSessionsGrouped(agentId: string): Promise<AgentSessionsResponse> {
    const conn = acpRuntime.getConnection(agentId);
    const index = await store.loadBoardIndex();
    const indexBySession = new Map<string, (typeof index)[string]>();
    for (const entry of Object.values(index)) {
      if (entry.agentId === agentId && entry.sessionId) {
        indexBySession.set(entry.sessionId, entry);
      }
    }

    let listed: Awaited<ReturnType<typeof conn.listSessions>> = [];
    if (conn.profile.installed) {
      try {
        listed = await conn.listSessions();
      } catch {
        // Fallback to local indexed boards if agent fails to connect
      }
    }

    const sessionMap = new Map<string, AcpSessionSummary>();
    for (const s of listed) {
      const boardId = makeSessionBoardId(agentId, s.sessionId);
      const local = indexBySession.get(s.sessionId) ?? index[boardId];
      sessionMap.set(s.sessionId, {
        sessionId: s.sessionId,
        agentId,
        boardId,
        cwd: local?.cwd || s.cwd,
        title: local?.title || s.title,
        updatedAt:
          local && local.updatedAt > s.updatedAt ? local.updatedAt : s.updatedAt,
        hasBoard: Boolean(local),
        widgetCount: local?.widgetCount ?? 0,
        permissionMode: local?.permissionMode ?? 'auto',
        pluginId: local?.pluginId ?? null,
      });
    }

    // Merge local boards not returned by session/list (e.g. agents without list capability)
    for (const entry of Object.values(index)) {
      if (entry.agentId !== agentId || entry.pluginId) continue;
      const sid = entry.sessionId || entry.boardId;
      if (sessionMap.has(sid)) continue;
      sessionMap.set(sid, {
        sessionId: sid,
        agentId,
        boardId: entry.boardId,
        cwd: entry.cwd,
        title: entry.title,
        updatedAt: entry.updatedAt,
        hasBoard: true,
        widgetCount: entry.widgetCount,
        permissionMode: entry.permissionMode,
        pluginId: entry.pluginId,
      });
    }

    // Group by project cwd
    const groupMap = new Map<string, ProjectSessionGroup>();
    for (const item of sessionMap.values()) {
      const normalizedCwd = path.resolve(item.cwd || process.cwd());
      let grp = groupMap.get(normalizedCwd);
      if (!grp) {
        grp = {
          cwd: normalizedCwd,
          projectName: path.basename(normalizedCwd) || normalizedCwd,
          latestUpdatedAt: item.updatedAt,
          sessions: [],
        };
        groupMap.set(normalizedCwd, grp);
      }
      grp.sessions.push({ ...item, cwd: normalizedCwd });
      if (item.updatedAt > grp.latestUpdatedAt) {
        grp.latestUpdatedAt = item.updatedAt;
      }
    }

    const projects = Array.from(groupMap.values())
      .map((g) => ({
        ...g,
        sessions: g.sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      }))
      .sort((a, b) => b.latestUpdatedAt.localeCompare(a.latestUpdatedAt));

    const allSessions = Array.from(sessionMap.values());
    return {
      agent: conn.getSnapshot(),
      projects,
      totalSessions: allSessions.length,
      boardSessionsCount: allSessions.filter((s) => s.hasBoard).length,
    };
  }

  async function serveStaticWeb(pathname: string, res: ServerResponse): Promise<boolean> {
    try {
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let candidate = path.resolve(webDistDir, rel);
      if (!candidate.startsWith(webDistDir)) return false;

      let stat;
      try {
        stat = await fs.stat(candidate);
      } catch {
        // SPA history fallback for non-asset routes
        if (!path.extname(rel)) {
          candidate = path.join(webDistDir, 'index.html');
          stat = await fs.stat(candidate);
        } else {
          return false;
        }
      }

      if (stat.isDirectory()) {
        candidate = path.join(candidate, 'index.html');
      }

      const data = await fs.readFile(candidate);
      const ext = path.extname(candidate).toLowerCase();
      const isHtml = ext === '.html';
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=31536000, immutable',
      });
      res.end(data);
      return true;
    } catch {
      return false;
    }
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Embedded Streamable HTTP MCP endpoint
      if (pathname === '/mcp' || pathname === '/mcp/') {
        await mcpServer.handleHttpRequest(req, res);
        return;
      }

      // Health
      if (method === 'GET' && pathname === '/api/health') {
        let webDistAvailable = false;
        try {
          await fs.access(path.join(webDistDir, 'index.html'));
          webDistAvailable = true;
        } catch {
          webDistAvailable = false;
        }
        const payload: HealthResponse = {
          ok: true,
          name: 'open-board',
          version: '0.1.0',
          dataDir,
          port: boundPort,
          webDistAvailable,
          agents: acpRuntime.listProfiles().map((a) => ({
            id: a.id,
            name: a.name,
            installed: a.installed,
            connected: a.connected,
          })),
          plugins: pluginHost.listSummaries().map((p) => ({
            id: p.id,
            status: p.status,
            error: p.error,
          })),
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        };
        sendJson(res, 200, payload);
        return;
      }

      // Settings
      if (method === 'GET' && pathname === '/api/settings') {
        sendJson(res, 200, await store.loadSettings());
        return;
      }
      if (method === 'PUT' && pathname === '/api/settings') {
        const patch = await readJsonBody<Partial<OpenBoardSettings>>(req);
        sendJson(res, 200, await store.saveSettings(patch));
        return;
      }

      // Plugins management (dynamic external plugin registration, validation, enable/disable, removal, assets)
      if (method === 'GET' && pathname === '/api/plugins') {
        sendJson(res, 200, { plugins: pluginHost.listSummaries() });
        return;
      }
      if (method === 'POST' && pathname === '/api/plugins/register') {
        const body = await readJsonBody<{
          sourcePath?: string;
          enabled?: boolean;
          config?: Record<string, unknown>;
        }>(req);
        try {
          const plugin = await pluginHost.registerExternalPlugin({
            sourcePath: String(body.sourcePath ?? ''),
            enabled: body.enabled,
            config: body.config,
          });
          const all = pluginHost.listSummaries();
          broadcastAll({ type: 'plugins_updated', plugins: all });
          sendJson(res, 200, { plugin, plugins: all });
        } catch (err) {
          sendError(res, 400, err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const pluginAssetMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/assets\/(.+)$/);
      if (pluginAssetMatch && (method === 'GET' || method === 'HEAD')) {
        const pluginId = decodeURIComponent(pluginAssetMatch[1]);
        const relAsset = decodeURIComponent(pluginAssetMatch[2]);
        if (await pluginHost.servePluginAsset(pluginId, relAsset, res)) return;
        sendError(res, 404, `Plugin asset not found: ${relAsset}`);
        return;
      }
      const pluginMatch = pathname.match(/^\/api\/plugins\/([^/]+)$/);
      if (pluginMatch && method === 'PUT') {
        const pluginId = decodeURIComponent(pluginMatch[1]);
        const body = await readJsonBody<{
          enabled?: boolean;
          config?: Record<string, unknown>;
          sourcePath?: string;
        }>(req);
        const updated = await pluginHost.configurePlugin(pluginId, body);
        const all = pluginHost.listSummaries();
        broadcastAll({ type: 'plugins_updated', plugins: all });
        sendJson(res, 200, { plugin: updated, plugins: all });
        return;
      }
      if (pluginMatch && method === 'DELETE') {
        const pluginId = decodeURIComponent(pluginMatch[1]);
        try {
          await pluginHost.removePlugin(pluginId);
          const all = pluginHost.listSummaries();
          broadcastAll({ type: 'plugins_updated', plugins: all });
          sendJson(res, 200, { ok: true, plugins: all });
        } catch (err) {
          sendError(res, 400, err instanceof Error ? err.message : String(err));
        }
        return;
      }

      // Dispatch active plugin routes (/api/plugins/<id>/...)
      if (pathname.startsWith('/api/plugins/')) {
        const handled = await pluginHost.dispatchRoute({
          req,
          res,
          url,
          pathname,
          method,
          readJsonBody: () => readJsonBody(req),
          sendJson: (status, body) => sendJson(res, status, body),
          sendError: (status, message, extra) => sendError(res, status, message, extra),
        });
        if (handled) return;
      }

      // ACP Agents list
      if (method === 'GET' && pathname === '/api/agents') {
        sendJson(res, 200, { agents: acpRuntime.listProfiles() });
        return;
      }

      // ACP Agent sessions grouped by project cwd
      const agentSessionsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/sessions$/);
      if (agentSessionsMatch && method === 'GET') {
        const agentId = decodeURIComponent(agentSessionsMatch[1]);
        sendJson(res, 200, await getAgentSessionsGrouped(agentId));
        return;
      }

      // Create new freeform ACP session + whiteboard
      if (method === 'POST' && pathname === '/api/sessions/create') {
        const body = await readJsonBody<CreateSessionBoardRequest>(req);
        const settings = await store.loadSettings();
        const agentId = body.agentId || acpRuntime.getDefaultAgentId(settings.defaultAgentId);
        const conn = acpRuntime.getConnection(agentId);
        const cwd = path.resolve(body.cwd?.trim() || conn.profile.defaultCwd || process.cwd());
        const stat = await fs.stat(cwd).catch(() => null);
        if (!stat || !stat.isDirectory()) {
          sendError(res, 400, `工作目录不存在或不是有效文件夹：${cwd}`);
          return;
        }
        const permissionMode: PermissionMode =
          body.permissionMode === 'ask' || body.permissionMode === 'auto'
            ? body.permissionMode
            : settings.defaultPermissionMode;

        let sessionId: string;
        if (conn.profile.installed) {
          sessionId = await conn.createSession({ cwd, permissionMode });
        } else {
          sessionId = `local_${crypto.randomBytes(6).toString('hex')}`;
        }

        const boardId = makeSessionBoardId(agentId, sessionId);
        const title = body.title?.trim() || `${path.basename(cwd) || '项目'} 白板`;
        const board = await store.mutateBoard(
          boardId,
          (curr) => ({
            ...curr,
            title,
            agentId,
            sessionId,
            cwd,
            permissionMode,
          }),
          { title, agentId, sessionId, cwd, permissionMode },
        );
        conn.bindSessionMeta(sessionId, { boardId, roomKey: boardId, cwd, permissionMode });
        sendJson(res, 201, { boardId, sessionId, board });
        return;
      }

      // Open (attach whiteboard to) an existing ACP session & hydrate history if fresh
      if (method === 'POST' && pathname === '/api/sessions/open') {
        const body = await readJsonBody<OpenSessionBoardRequest>(req);
        const agentId = body.agentId?.trim();
        const sessionId = body.sessionId?.trim();
        if (!agentId || !sessionId) {
          sendError(res, 400, '缺少 agentId 或 sessionId');
          return;
        }
        const conn = acpRuntime.getConnection(agentId);
        const cwd = path.resolve(body.cwd?.trim() || conn.profile.defaultCwd || process.cwd());
        const boardId = makeSessionBoardId(agentId, sessionId);
        const alreadyExists = await store.hasBoard(boardId);
        const settings = await store.loadSettings();

        let board: BoardState;
        if (alreadyExists) {
          board = await store.loadBoard(boardId);
        } else {
          const history = conn.profile.installed
            ? await conn.loadSessionWithHistory({
                sessionId,
                cwd,
                permissionMode: settings.defaultPermissionMode,
              })
            : [];
          board = await store.mutateBoard(
            boardId,
            (curr) => {
              const widgets = curr.widgets.map((w) => {
                if (w.type !== 'ai-chat') return w;
                return {
                  ...w,
                  data: {
                    ...w.data,
                    messages: history.length > 0 ? history : w.data.messages,
                  },
                };
              });
              return {
                ...curr,
                title: body.title?.trim() || curr.title || '白板会话',
                agentId,
                sessionId,
                cwd,
                permissionMode: settings.defaultPermissionMode,
                widgets,
              };
            },
            {
              title: body.title?.trim() || '白板会话',
              agentId,
              sessionId,
              cwd,
              permissionMode: settings.defaultPermissionMode,
            },
          );
        }

        conn.bindSessionMeta(sessionId, {
          boardId,
          roomKey: boardId,
          cwd: board.cwd || cwd,
          permissionMode: board.permissionMode ?? settings.defaultPermissionMode,
        });

        sendJson(res, 200, { boardId, sessionId, board });
        return;
      }

      // Generic Board CRUD: GET/PUT/DELETE /api/boards/:boardId
      const boardMatch = pathname.match(/^\/api\/boards\/([^/]+)$/);
      if (boardMatch) {
        const boardId = decodeURIComponent(boardMatch[1]);
        if (method === 'GET') {
          const board = await store.loadBoard(boardId);
          sendJson(res, 200, { board });
          return;
        }
        if (method === 'PUT') {
          const patch = await readJsonBody<UpdateBoardRequest>(req);
          try {
            const updated = await store.updateViewportAndWidgets(boardId, patch);
            if (patch.permissionMode && updated.agentId && updated.sessionId) {
              try {
                acpRuntime
                  .getConnection(updated.agentId)
                  .updateSessionPermissionMode(updated.sessionId, patch.permissionMode);
              } catch {
                // ignore if agent not connected
              }
            }
            broadcast(boardId, { type: 'board_patch', roomKey: boardId, board: updated });
            sendJson(res, 200, { board: updated });
          } catch (err) {
            if (err instanceof RevisionConflictError) {
              sendError(res, 409, err.message, { board: err.currentBoard });
              return;
            }
            throw err;
          }
          return;
        }
        if (method === 'DELETE') {
          await store.deleteBoard(boardId);
          sendJson(res, 200, { ok: true, boardId });
          return;
        }
      }

      // Board Intent: POST /api/boards/:boardId/intent
      const boardIntentMatch = pathname.match(/^\/api\/boards\/([^/]+)\/intent$/);
      if (boardIntentMatch && method === 'POST') {
        const boardId = decodeURIComponent(boardIntentMatch[1]);
        const body = await readJsonBody<BoardIntentRequest>(req);
        const parsed = parseSessionBoardId(boardId);
        const isSilent = body.intent === 'pen_idle_observe';
        const resTurn = await runBoardTurn({
          boardId,
          agentId: parsed?.agentId,
          sessionId: parsed?.sessionId,
          intent: body,
          fastLowEffort: isSilent,
          silent: isSilent,
          imageBase64: body.imageBase64,
          imageMimeType: body.imageMimeType,
          audioBase64: body.audioBase64,
          audioMimeType: body.audioMimeType,
        });
        sendJson(res, 200, { ok: true, ...resTurn });
        return;
      }

      // Board Cancel Turn: POST /api/boards/:boardId/cancel
      const boardCancelMatch = pathname.match(/^\/api\/boards\/([^/]+)\/cancel$/);
      if (boardCancelMatch && method === 'POST') {
        const boardId = decodeURIComponent(boardCancelMatch[1]);
        const board = await store.loadBoard(boardId);
        if (board.agentId && board.sessionId) {
          await acpRuntime.getConnection(board.agentId).cancelSession(board.sessionId);
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Interactive Widget Telemetry: POST /api/boards/:boardId/telemetry
      const boardTelemetryMatch = pathname.match(/^\/api\/boards\/([^/]+)\/telemetry$/);
      if (boardTelemetryMatch && method === 'POST') {
        const boardId = decodeURIComponent(boardTelemetryMatch[1]);
        const body = await readJsonBody<WidgetTelemetryRequest>(req);
        const updated = await store.mutateBoard(boardId, (board) => ({
          ...board,
          widgets: board.widgets.map((w) => {
            if (w.id !== body.widgetId || w.type !== 'interactive-web') return w;
            return {
              ...w,
              updatedAt: new Date().toISOString(),
              data: {
                ...w.data,
                telemetry: body.state,
                telemetryUpdatedAt: new Date().toISOString(),
              },
            };
          }),
        }));
        broadcast(boardId, { type: 'board_patch', roomKey: boardId, board: updated });
        sendJson(res, 200, { ok: true });
        return;
      }

      // Interactive Widget HTML (strict CSP sandbox): GET /api/boards/:boardId/widgets/:widgetId/html
      const widgetHtmlMatch = pathname.match(/^\/api\/boards\/([^/]+)\/widgets\/([^/]+)\/html$/);
      if (widgetHtmlMatch && method === 'GET') {
        const boardId = decodeURIComponent(widgetHtmlMatch[1]);
        const widgetId = decodeURIComponent(widgetHtmlMatch[2]);
        const rawHtml = await store.readWidgetHtml(boardId, widgetId);
        if (!rawHtml) {
          sendError(res, 404, '未找到交互组件 HTML');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Content-Security-Policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;",
        });
        res.end(injectWidgetBridge(rawHtml));
        return;
      }

      // Board Read-only File Listing & Preview (scoped strictly inside board cwd)
      const boardFilesMatch = pathname.match(/^\/api\/boards\/([^/]+)\/files$/);
      if (boardFilesMatch && method === 'GET') {
        const boardId = decodeURIComponent(boardFilesMatch[1]);
        const cwd = await store.resolveBoardCwd(boardId);
        const relPath = url.searchParams.get('path');
        if (relPath) {
          const start = url.searchParams.get('startLine');
          const end = url.searchParams.get('endLine');
          const fileData = await readWorkspaceFile(
            cwd,
            relPath,
            start ? Number(start) : undefined,
            end ? Number(end) : undefined,
          );
          sendJson(res, 200, fileData);
        } else {
          const dir = url.searchParams.get('dir') ?? '';
          sendJson(res, 200, await listWorkspaceFiles(cwd, dir));
        }
        return;
      }

      // Permission Resolve: POST /api/permissions/:requestId
      const permMatch = pathname.match(/^\/api\/permissions\/([^/]+)$/);
      if (permMatch && method === 'POST') {
        const requestId = decodeURIComponent(permMatch[1]);
        const body = await readJsonBody<PermissionResolveRequest>(req);
        const resolved = acpRuntime.resolvePermission(requestId, body);
        if (!resolved) {
          sendError(res, 404, '该权限请求已过期或已处理');
          return;
        }
        sendJson(res, 200, { ok: true, requestId });
        return;
      }

      // Static Web UI (GET / HEAD) — never shadow unmatched /api/* or /mcp routes with index.html
      if (
        (method === 'GET' || method === 'HEAD') &&
        !pathname.startsWith('/api/') &&
        pathname !== '/api' &&
        !pathname.startsWith('/mcp')
      ) {
        if (await serveStaticWeb(pathname, res)) return;
      }

      sendError(res, 404, `Not found: ${method} ${pathname}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendError(res, 500, msg);
    }
  });

  // WebSocket server at /ws
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    allClients.add(ws);
    const subscribed = new Set<string>();
    ws.send(JSON.stringify({ type: 'connected', serverTime: new Date().toISOString() } satisfies WsEvent));

    ws.on('message', (raw) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(String(raw)) as WsClientMessage;
      } catch {
        return;
      }
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', serverTime: new Date().toISOString() } satisfies WsEvent));
      } else if (msg.type === 'subscribe' && msg.roomKey) {
        subscribed.add(msg.roomKey);
        let set = roomClients.get(msg.roomKey);
        if (!set) {
          set = new Set();
          roomClients.set(msg.roomKey, set);
        }
        set.add(ws);
      } else if (msg.type === 'unsubscribe' && msg.roomKey) {
        subscribed.delete(msg.roomKey);
        roomClients.get(msg.roomKey)?.delete(ws);
      }
    });

    ws.on('close', () => {
      allClients.delete(ws);
      for (const key of subscribed) {
        roomClients.get(key)?.delete(ws);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(configuredPort, host, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        boundPort = addr.port;
      }
      resolve();
    });
  });

  const close = async () => {
    await pluginHost.shutdown();
    await acpRuntime.closeAll();
    for (const ws of allClients) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return {
    server,
    wss,
    host,
    port: boundPort,
    dataDir,
    store,
    acpRuntime,
    mcpServer,
    pluginHost,
    close,
  };
}
