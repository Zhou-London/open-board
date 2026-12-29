import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  CardVariant,
  CardWidget,
  FilePreviewWidget,
  InkGroupWidget,
  InteractiveWebWidget,
  SketchWidget,
  Widget,
  WsEvent,
} from '@open-board/core';
import type { McpToolCallResult, McpToolRegistration } from '@open-board/core/server';
import {
  BoardStore,
  findNonOverlappingPosition,
  nextZIndex,
} from './board-store.js';
import { readWorkspaceFile } from './file-browser.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const CORE_MCP_TOOLS = [
  {
    name: 'board_get_state',
    description:
      '读取指定白板的当前组件列表、位置、交互组件遥测状态与手绘修订号，方便增量更新或避免遮挡。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: '目标白板 boardId' },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'board_upsert_card',
    description:
      '在白板上创建或更新一张富文本卡片（Markdown + LaTeX + GFM 表格 + Obsidian Callout）或批注便签（variant="annotation"）。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: '目标白板 boardId' },
        widgetId: { type: 'string', description: '可选，传入已有 ID 则原地更新' },
        title: { type: 'string', description: '卡片标题' },
        markdown: { type: 'string', description: '正文 Markdown，支持 $...$ / $$...$$ 公式与 > [!TIP] 提示块' },
        variant: {
          type: 'string',
          enum: ['note', 'concept', 'annotation', 'summary'],
          description: '卡片样式：note/concept（白卡）、annotation（红边批注便签）、summary（总结）',
        },
        anchorWidgetId: { type: 'string', description: '可选，紧贴哪个组件旁边摆放' },
        replacesWidgetId: { type: 'string', description: '可选，替换并折叠某个旧卡片' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选标签' },
        width: { type: 'number', description: '可选宽度 px（默认 440）' },
        height: { type: 'number', description: '可选高度 px（默认 380）' },
      },
      required: ['boardId', 'title', 'markdown'],
    },
  },
  {
    name: 'board_render_web_widget',
    description:
      '在白板上生成或更新一个 100% 自包含单文件 HTML/JS 交互可视化/实验模拟器组件（严禁外部 CDN，复用注入的 HeroUI CSS 变量）。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: '目标白板 boardId' },
        widgetId: { type: 'string', description: '可选，更新已有交互组件 ID' },
        title: { type: 'string', description: '组件标题' },
        description: { type: 'string', description: '一句话说明交互方式' },
        html: { type: 'string', description: '完整自包含 HTML 文档' },
        replacesWidgetId: { type: 'string', description: '可选，替换并折叠某个旧组件' },
        width: { type: 'number', description: '可选宽度 px（默认 560）' },
        height: { type: 'number', description: '可选高度 px（默认 440）' },
      },
      required: ['boardId', 'title', 'html'],
    },
  },
  {
    name: 'board_open_file',
    description:
      '读取当前白板工作目录（cwd）内的代码或文本文件，并将其以带语法高亮与行号的只读预览卡贴到白板上。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: '目标白板 boardId' },
        widgetId: { type: 'string', description: '可选，更新已有预览卡 ID' },
        relPath: { type: 'string', description: '相对工作目录的文件路径，如 src/index.ts' },
        title: { type: 'string', description: '可选卡片标题，默认使用文件路径' },
        startLine: { type: 'number', description: '可选起始行号（1-indexed）' },
        endLine: { type: 'number', description: '可选结束行号（1-indexed）' },
        highlightStart: { type: 'number', description: '可选高亮起始行号' },
        highlightEnd: { type: 'number', description: '可选高亮结束行号' },
        anchorWidgetId: { type: 'string', description: '可选，摆放在哪个组件旁边' },
        width: { type: 'number', description: '可选宽度 px（默认 560）' },
        height: { type: 'number', description: '可选高度 px（默认 460）' },
      },
      required: ['boardId', 'relPath'],
    },
  },
  {
    name: 'board_focus_widget',
    description: '将白板视口平滑聚焦并高亮到指定组件。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        widgetId: { type: 'string' },
      },
      required: ['boardId', 'widgetId'],
    },
  },
  {
    name: 'board_remove_widget',
    description: '从白板上移除不再需要的非锁定组件。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        widgetId: { type: 'string' },
      },
      required: ['boardId', 'widgetId'],
    },
  },
] as const;

function textResult(payload: unknown, isError = false): McpToolCallResult {
  return {
    isError,
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function resolveBoardIdArg(args: Record<string, unknown>): string {
  const direct = typeof args.boardId === 'string' ? args.boardId.trim() : '';
  if (direct) return direct;
  // Backwards compatibility for legacy Vault prompts passing (slug, nodeId)
  const slug = typeof args.slug === 'string' ? args.slug.trim() : '';
  const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
  if (slug && nodeId) return `vault:${slug}/${nodeId}`;
  throw new Error('缺少必需参数 boardId');
}

export class OpenBoardMcpServer {
  private readonly store: BoardStore;
  private readonly broadcast: (roomKey: string, event: WsEvent) => void;
  private readonly pluginTools = new Map<string, McpToolRegistration>();

  constructor(options: {
    store: BoardStore;
    broadcast: (roomKey: string, event: WsEvent) => void;
  }) {
    this.store = options.store;
    this.broadcast = options.broadcast;
  }

  registerTool(tool: McpToolRegistration): void {
    this.pluginTools.set(tool.definition.name, tool);
  }

  unregisterTool(name: string): void {
    this.pluginTools.delete(name);
  }

  listToolDefinitions(): Array<Record<string, unknown>> {
    const core = CORE_MCP_TOOLS.map((t) => ({ ...t }));
    const plugin = Array.from(this.pluginTools.values()).map((t) => ({ ...t.definition }));
    return [...core, ...plugin];
  }

  async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          name: 'open-board',
          version: '0.1.0',
          transport: 'streamable-http',
          tools: this.listToolDefinitions().map((t) => t.name),
        }),
      );
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf-8').trim();
    if (!raw) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Empty body' }));
      return;
    }

    let body: JsonRpcRequest | JsonRpcRequest[];
    try {
      body = JSON.parse(raw) as JsonRpcRequest | JsonRpcRequest[];
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }

    const requests = Array.isArray(body) ? body : [body];
    const responses: Record<string, unknown>[] = [];
    for (const item of requests) {
      const resp = await this.dispatchJsonRpc(item);
      if (resp) responses.push(resp);
    }

    if (responses.length === 0) {
      res.writeHead(202);
      res.end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(Array.isArray(body) ? responses : responses[0]));
  }

  private async dispatchJsonRpc(msg: JsonRpcRequest): Promise<Record<string, unknown> | null> {
    const id = msg.id;
    const isNotification = id === undefined || id === null;

    if (msg.method === 'notifications/initialized' || msg.method === 'initialized') {
      return null;
    }

    try {
      if (msg.method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'open-board', version: '0.1.0' },
          },
        };
      }

      if (msg.method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }

      if (msg.method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: this.listToolDefinitions() },
        };
      }

      if (msg.method === 'tools/call') {
        const params = msg.params ?? {};
        const name = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const result = await this.callTool(name, args);
        return { jsonrpc: '2.0', id, result };
      }

      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    try {
      switch (name) {
        case 'board_get_state':
        case 'studio_get_board_state':
          return await this.handleGetState(args);
        case 'board_upsert_card':
        case 'studio_upsert_knowledge_card':
          return await this.handleUpsertCard(args);
        case 'board_render_web_widget':
        case 'studio_render_interactive_widget':
          return await this.handleRenderWebWidget(args);
        case 'board_open_file':
          return await this.handleOpenFile(args);
        case 'board_focus_widget':
          return await this.handleFocusWidget(args);
        case 'board_remove_widget':
          return await this.handleRemoveWidget(args);
        default: {
          const pluginTool = this.pluginTools.get(name);
          if (pluginTool) {
            return await pluginTool.handler(args);
          }
          return textResult(`未知工具：${name}`, true);
        }
      }
    } catch (err) {
      return textResult(err instanceof Error ? err.message : String(err), true);
    }
  }

  private async handleGetState(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const board = await this.store.loadBoard(boardId);
    return textResult({
      boardId: board.boardId,
      cwd: board.cwd,
      revision: board.revision,
      viewport: board.viewport,
      widgets: board.widgets.map((w) => ({
        id: w.id,
        type: w.type,
        title: w.title,
        collapsed: Boolean(w.collapsed),
        layout: w.layout,
        summary:
          w.type === 'interactive-web'
            ? { version: w.data.version, telemetry: w.data.telemetry }
            : w.type === 'file-preview'
              ? { relPath: w.data.relPath, startLine: w.data.startLine, endLine: w.data.endLine }
              : w.type === 'ink-group' || w.type === 'sketch'
                ? {
                    strokes: ((w as InkGroupWidget | SketchWidget).data.strokes ?? []).length,
                    revision: (w as InkGroupWidget | SketchWidget).data.revision,
                  }
                : undefined,
      })),
    });
  }

  private async handleUpsertCard(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const title = String(args.title ?? '').trim() || '知识卡片';
    const markdown = String(args.markdown ?? '').trim();
    if (!markdown) throw new Error('markdown 不能为空');

    const rawVariant = String(args.variant ?? 'concept');
    const variant: CardVariant =
      rawVariant === 'annotation' || rawVariant === 'summary' || rawVariant === 'note'
        ? rawVariant
        : 'concept';
    const requestedId =
      typeof args.widgetId === 'string' && args.widgetId.trim() ? args.widgetId.trim() : undefined;
    const anchorWidgetId =
      typeof args.anchorWidgetId === 'string' && args.anchorWidgetId.trim()
        ? args.anchorWidgetId.trim()
        : undefined;
    const replacesWidgetId =
      typeof args.replacesWidgetId === 'string' && args.replacesWidgetId.trim()
        ? args.replacesWidgetId.trim()
        : undefined;
    const tags = Array.isArray(args.tags)
      ? args.tags.map((t) => String(t).trim()).filter(Boolean)
      : undefined;

    let createdId = requestedId || `w-card-${crypto.randomBytes(4).toString('hex')}`;
    const saved = await this.store.mutateBoard(boardId, (board) => {
      const now = new Date().toISOString();
      const existing = requestedId ? board.widgets.find((w) => w.id === requestedId) : undefined;
      const defaultW = variant === 'annotation' ? 360 : 480;
      const defaultH = variant === 'annotation' ? 240 : 400;
      const w = Math.max(280, Math.min(820, Number(args.width) || existing?.layout.w || defaultW));
      const h = Math.max(180, Math.min(840, Number(args.height) || existing?.layout.h || defaultH));

      const pos = existing
        ? { x: existing.layout.x, y: existing.layout.y }
        : findNonOverlappingPosition(
            board.widgets,
            w,
            h,
            replacesWidgetId || anchorWidgetId,
            Boolean(replacesWidgetId),
          );

      const widgetType: CardWidget['type'] = boardId.startsWith('vault:') ? 'knowledge-card' : 'card';
      const cardWidget: CardWidget = {
        id: existing ? existing.id : createdId,
        type: existing && (existing.type === 'card' || existing.type === 'knowledge-card')
          ? existing.type
          : widgetType,
        title,
        layout: {
          x: pos.x,
          y: pos.y,
          w,
          h,
          z: nextZIndex(board.widgets),
        },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        createdBy: 'ai',
        collapsed: false,
        data: {
          variant,
          markdown,
          anchorWidgetId,
          tags,
          replacesWidgetId,
          masteryStatus: variant === 'annotation' ? undefined : 'unread',
        },
      };
      createdId = cardWidget.id;

      let widgets: Widget[] = board.widgets.map((item) => {
        if (replacesWidgetId && item.id === replacesWidgetId) {
          const prevData = (item.data ?? {}) as Record<string, unknown>;
          const prevSup = Array.isArray(prevData.supersededByIds)
            ? (prevData.supersededByIds as string[])
            : [];
          return {
            ...item,
            collapsed: true,
            updatedAt: now,
            data: {
              ...prevData,
              supersededByIds: prevSup.includes(createdId) ? prevSup : [...prevSup, createdId],
            },
          } as Widget;
        }
        return item;
      });

      const idx = widgets.findIndex((item) => item.id === createdId);
      if (idx >= 0) {
        widgets[idx] = cardWidget;
      } else {
        widgets = [...widgets, cardWidget];
      }
      return { ...board, widgets };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
      focusWidgetId: createdId,
      highlightWidgetId: createdId,
    });

    return textResult({ ok: true, boardId, widgetId: createdId, revision: saved.revision });
  }

  private async handleRenderWebWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const title = String(args.title ?? '').trim() || '交互实验组件';
    const html = String(args.html ?? '').trim();
    if (!html) throw new Error('html 不能为空');

    const description =
      typeof args.description === 'string' && args.description.trim()
        ? args.description.trim()
        : undefined;
    const requestedId =
      typeof args.widgetId === 'string' && args.widgetId.trim() ? args.widgetId.trim() : undefined;
    const replacesWidgetId =
      typeof args.replacesWidgetId === 'string' && args.replacesWidgetId.trim()
        ? args.replacesWidgetId.trim()
        : undefined;

    const widgetId = requestedId || `w-lab-${crypto.randomBytes(4).toString('hex')}`;
    await this.store.saveWidgetHtml(boardId, widgetId, html);
    const htmlUrl = this.store.buildWidgetHtmlUrl(boardId, widgetId);

    const saved = await this.store.mutateBoard(boardId, (board) => {
      const now = new Date().toISOString();
      const existing = board.widgets.find((w) => w.id === widgetId);
      const prevVersion =
        existing && existing.type === 'interactive-web'
          ? Number((existing as InteractiveWebWidget).data.version ?? 0)
          : 0;
      const w = Math.max(360, Math.min(960, Number(args.width) || existing?.layout.w || 560));
      const h = Math.max(280, Math.min(900, Number(args.height) || existing?.layout.h || 460));
      const pos = existing
        ? { x: existing.layout.x, y: existing.layout.y }
        : findNonOverlappingPosition(
            board.widgets,
            w,
            h,
            replacesWidgetId,
            Boolean(replacesWidgetId),
          );

      const webWidget: InteractiveWebWidget = {
        id: widgetId,
        type: 'interactive-web',
        title,
        layout: { x: pos.x, y: pos.y, w, h, z: nextZIndex(board.widgets) },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        createdBy: 'ai',
        collapsed: false,
        data: {
          htmlUrl,
          description,
          version: prevVersion + 1,
          replacesWidgetId,
          masteryStatus: 'unread',
        },
      };

      let widgets: Widget[] = board.widgets.map((item) => {
        if (replacesWidgetId && item.id === replacesWidgetId) {
          return { ...item, collapsed: true, updatedAt: now };
        }
        return item;
      });
      const idx = widgets.findIndex((item) => item.id === widgetId);
      if (idx >= 0) widgets[idx] = webWidget;
      else widgets = [...widgets, webWidget];
      return { ...board, widgets };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
      focusWidgetId: widgetId,
      highlightWidgetId: widgetId,
    });

    return textResult({ ok: true, boardId, widgetId, htmlUrl, revision: saved.revision });
  }

  private async handleOpenFile(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const relPath = String(args.relPath ?? '').trim();
    if (!relPath) throw new Error('relPath 不能为空');

    const cwd = await this.store.resolveBoardCwd(boardId);
    const startLine = args.startLine !== undefined ? Number(args.startLine) : undefined;
    const endLine = args.endLine !== undefined ? Number(args.endLine) : undefined;
    const fileData = await readWorkspaceFile(cwd, relPath, startLine, endLine);

    const requestedId =
      typeof args.widgetId === 'string' && args.widgetId.trim() ? args.widgetId.trim() : undefined;
    const anchorWidgetId =
      typeof args.anchorWidgetId === 'string' && args.anchorWidgetId.trim()
        ? args.anchorWidgetId.trim()
        : undefined;
    const title =
      typeof args.title === 'string' && args.title.trim() ? args.title.trim() : fileData.relPath;
    const hlStart = args.highlightStart !== undefined ? Number(args.highlightStart) : undefined;
    const hlEnd = args.highlightEnd !== undefined ? Number(args.highlightEnd) : undefined;
    const highlightLines: [number, number] | undefined =
      hlStart !== undefined && Number.isFinite(hlStart)
        ? [hlStart, hlEnd !== undefined && Number.isFinite(hlEnd) ? Math.max(hlStart, hlEnd) : hlStart]
        : undefined;

    let widgetId = requestedId || `w-file-${crypto.randomBytes(4).toString('hex')}`;
    const saved = await this.store.mutateBoard(boardId, (board) => {
      const now = new Date().toISOString();
      const existing = requestedId ? board.widgets.find((w) => w.id === requestedId) : undefined;
      const w = Math.max(360, Math.min(920, Number(args.width) || existing?.layout.w || 560));
      const h = Math.max(260, Math.min(840, Number(args.height) || existing?.layout.h || 460));
      const pos = existing
        ? { x: existing.layout.x, y: existing.layout.y }
        : findNonOverlappingPosition(board.widgets, w, h, anchorWidgetId);

      const fileWidget: FilePreviewWidget = {
        id: existing ? existing.id : widgetId,
        type: 'file-preview',
        title,
        layout: { x: pos.x, y: pos.y, w, h, z: nextZIndex(board.widgets) },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        createdBy: 'ai',
        data: {
          relPath: fileData.relPath,
          absPath: fileData.absPath,
          language: fileData.language,
          content: fileData.content,
          totalLines: fileData.totalLines,
          startLine: fileData.startLine,
          endLine: fileData.endLine,
          highlightLines,
          truncated: fileData.truncated,
          updatedAt: now,
        },
      };
      widgetId = fileWidget.id;

      const idx = board.widgets.findIndex((item) => item.id === widgetId);
      const widgets =
        idx >= 0
          ? board.widgets.map((item, i) => (i === idx ? fileWidget : item))
          : [...board.widgets, fileWidget];
      return { ...board, widgets };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
      focusWidgetId: widgetId,
      highlightWidgetId: widgetId,
    });

    return textResult({
      ok: true,
      boardId,
      widgetId,
      relPath: fileData.relPath,
      lines: `${fileData.startLine}-${fileData.endLine}/${fileData.totalLines}`,
    });
  }

  private async handleFocusWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const widgetId = String(args.widgetId ?? '').trim();
    if (!widgetId) throw new Error('widgetId 不能为空');
    const board = await this.store.loadBoard(boardId);
    const exists = board.widgets.some((w) => w.id === widgetId);
    if (!exists) throw new Error(`白板上未找到组件：${widgetId}`);
    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board,
      focusWidgetId: widgetId,
      highlightWidgetId: widgetId,
    });
    return textResult({ ok: true, boardId, focusWidgetId: widgetId });
  }

  private async handleRemoveWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = resolveBoardIdArg(args);
    const widgetId = String(args.widgetId ?? '').trim();
    if (!widgetId) throw new Error('widgetId 不能为空');

    const saved = await this.store.mutateBoard(boardId, (board) => {
      const target = board.widgets.find((w) => w.id === widgetId);
      if (!target) throw new Error(`未找到组件：${widgetId}`);
      if (target.locked || target.type === 'ai-chat') {
        throw new Error('该组件受保护，不允许移除');
      }
      return {
        ...board,
        widgets: board.widgets.filter((w) => w.id !== widgetId),
      };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
    });
    return textResult({ ok: true, boardId, removedWidgetId: widgetId, revision: saved.revision });
  }
}
