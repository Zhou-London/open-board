import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  findNonOverlappingPosition,
  nextZIndex,
  type CardVariant,
  type CardWidget,
  type FilePreviewWidget,
  type InkGroupWidget,
  type Widget,
  type WidgetChrome,
  type WsEvent,
} from '../core/index.js';
import type { McpToolCallResult, McpToolRegistration } from '../core/extension.js';
import { BoardStore } from './board-store.js';
import { validateWorkspaceFile } from './file-browser.js';
import type { WidgetRegistry } from './widget-registry.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const CORE_MCP_TOOLS = [
  {
    name: 'board_list_widgets',
    description: '列出当前白板可用组件类型（内置、组件库与本白板临时组件）；传 type 查详细 propsSchema。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        type: { type: 'string', description: '可选，只返回该组件的完整定义与 propsSchema' },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'board_call_widget',
    description: '在白板上创建、原地更新（传 widgetId）或原地替换（传 replaceWidgetId）一个组件实例。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        type: { type: 'string', description: '组件类型（由 board_list_widgets 获取或现场定义）' },
        props: { type: 'object', description: '符合该组件 propsSchema 的参数对象' },
        title: { type: 'string' },
        widgetId: { type: 'string', description: '原地更新已有组件 ID' },
        replaceWidgetId: { type: 'string', description: '原地替换并删除该旧组件 ID' },
        anchorWidgetId: { type: 'string', description: '紧邻该组件摆放' },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['boardId', 'type', 'props'],
    },
  },
  {
    name: 'board_define_widget',
    description:
      '为当前白板现场创建或更新一个 TSX 临时组件（仅本白板可见，可传 initialProps 一步上屏）。可用导入：react、@heroui/react、open-board/widget；组件默认导出接收 ({ data, title, host })，样式用 HeroUI 语义 CSS 变量或内联样式。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        type: { type: 'string', description: '2–48 位小写字母/数字/连字符标识' },
        name: { type: 'string' },
        description: { type: 'string', description: '一句话说明用途' },
        propsSchema: { type: 'object', description: '组件 data 的 JSON Schema' },
        code: { type: 'string', description: 'TSX 源码，须 export default 组件函数' },
        chrome: { type: 'string', enum: ['frame', 'frameless'] },
        defaultWidth: { type: 'number' },
        defaultHeight: { type: 'number' },
        initialProps: { type: 'object', description: '可选，定义后立即在白板上渲染一个实例' },
        title: { type: 'string' },
        replaceWidgetId: { type: 'string' },
      },
      required: ['boardId', 'type', 'name', 'description', 'code'],
    },
  },
  {
    name: 'board_get_state',
    description: '读取白板当前摆放的组件实例列表、位置与状态。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'board_focus_widget',
    description: '将白板视口聚焦并高亮到指定组件。',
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
    description: '从白板删除一个或多个非锁定组件。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        widgetId: { type: 'string' },
        widgetIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['boardId'],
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

function requireBoardId(args: Record<string, unknown>): string {
  const boardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
  if (!boardId) throw new Error('缺少必需参数 boardId');
  return boardId;
}

function optionalId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export class OpenBoardMcpServer {
  private readonly store: BoardStore;
  private readonly widgets: WidgetRegistry;
  private readonly broadcast: (roomKey: string, event: WsEvent) => void;
  private readonly pluginTools = new Map<string, McpToolRegistration>();

  constructor(options: {
    store: BoardStore;
    widgets: WidgetRegistry;
    broadcast: (roomKey: string, event: WsEvent) => void;
  }) {
    this.store = options.store;
    this.widgets = options.widgets;
    this.broadcast = options.broadcast;
  }

  registerTool(tool: McpToolRegistration): void {
    this.pluginTools.set(tool.definition.name, tool);
  }

  listToolDefinitions(): Array<Record<string, unknown>> {
    return [
      ...CORE_MCP_TOOLS.map((t) => ({ ...t })),
      ...Array.from(this.pluginTools.values()).map((t) => ({ ...t.definition })),
    ];
  }

  async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          name: 'open-board',
          version: '0.3.0',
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
      res.end(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }),
      );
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
            serverInfo: { name: 'open-board', version: '0.3.0' },
          },
        };
      }
      if (msg.method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (msg.method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: this.listToolDefinitions() } };
      }
      if (msg.method === 'tools/call') {
        const params = msg.params ?? {};
        const result = await this.callTool(
          String(params.name ?? ''),
          (params.arguments ?? {}) as Record<string, unknown>,
        );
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
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    try {
      switch (name) {
        case 'board_list_widgets':
          return await this.handleListWidgets(args);
        case 'board_call_widget':
          return await this.handleCallWidget(args);
        case 'board_define_widget':
          return await this.handleDefineWidget(args);
        case 'board_get_state':
          return await this.handleGetState(args);
        case 'board_focus_widget':
          return await this.handleFocusWidget(args);
        case 'board_remove_widget':
          return await this.handleRemoveWidget(args);
        default: {
          const pluginTool = this.pluginTools.get(name);
          if (pluginTool) return await pluginTool.handler(args);
          return textResult(`未知工具：${name}`, true);
        }
      }
    } catch (err) {
      return textResult(err instanceof Error ? err.message : String(err), true);
    }
  }

  private async handleListWidgets(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = requireBoardId(args);
    const requestedType = optionalId(args.type);
    if (requestedType) {
      const manifest = await this.widgets.getManifest(requestedType, boardId);
      if (!manifest) throw new Error(`未找到组件类型：${requestedType}`);
      return textResult(manifest);
    }

    const manifests = await this.widgets.listManifests(boardId);
    return textResult({
      boardId,
      widgets: manifests.map((m) => ({
        type: m.type,
        name: m.name,
        description: m.description,
        scope: m.scope,
        chrome: m.chrome,
        propsSchema: m.propsSchema,
      })),
    });
  }

  private async normalizeWidgetProps(
    boardId: string,
    type: string,
    rawProps: Record<string, unknown>,
    anchorWidgetId?: string,
  ): Promise<{ data: Record<string, unknown>; defaultTitle: string; defaultW?: number; defaultH?: number }> {
    if (type === 'card') {
      const markdown = String(rawProps.markdown ?? '').trim();
      if (!markdown) throw new Error('card 组件缺少必需字段 props.markdown');
      const rawVariant = String(rawProps.variant ?? 'concept');
      const variant: CardVariant =
        rawVariant === 'annotation' || rawVariant === 'summary' || rawVariant === 'note'
          ? rawVariant
          : 'concept';
      const tags = Array.isArray(rawProps.tags)
        ? rawProps.tags.map((t) => String(t).trim()).filter(Boolean)
        : undefined;
      const anchor = optionalId(rawProps.anchorWidgetId) ?? anchorWidgetId;
      const data: CardWidget['data'] = {
        variant,
        markdown,
        ...(anchor ? { anchorWidgetId: anchor } : {}),
        ...(tags && tags.length > 0 ? { tags } : {}),
      };
      return {
        data: data as unknown as Record<string, unknown>,
        defaultTitle: variant === 'annotation' ? '批注' : '卡片',
        defaultW: variant === 'annotation' ? 360 : 464,
        defaultH: variant === 'annotation' ? 240 : 380,
      };
    }

    if (type === 'file-preview') {
      const relPath = String(rawProps.relPath ?? '').trim();
      if (!relPath) throw new Error('file-preview 组件缺少必需字段 props.relPath');
      const cwd = await this.store.resolveBoardCwd(boardId);
      const verified = await validateWorkspaceFile(cwd, relPath);
      const startLine = rawProps.startLine !== undefined ? Number(rawProps.startLine) : undefined;
      const endLine = rawProps.endLine !== undefined ? Number(rawProps.endLine) : undefined;
      let highlightLines: [number, number] | undefined;
      if (Array.isArray(rawProps.highlightLines) && rawProps.highlightLines.length === 2) {
        const a = Number(rawProps.highlightLines[0]);
        const b = Number(rawProps.highlightLines[1]);
        if (Number.isFinite(a) && Number.isFinite(b)) highlightLines = [a, Math.max(a, b)];
      }
      const data: FilePreviewWidget['data'] = {
        relPath: verified.relPath,
        ...(startLine !== undefined && Number.isFinite(startLine) ? { startLine } : {}),
        ...(endLine !== undefined && Number.isFinite(endLine) ? { endLine } : {}),
        ...(highlightLines ? { highlightLines } : {}),
      };
      return {
        data: data as unknown as Record<string, unknown>,
        defaultTitle: verified.relPath,
      };
    }

    return {
      data: rawProps,
      defaultTitle: type,
    };
  }

  private async handleCallWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = requireBoardId(args);
    const type = optionalId(args.type);
    if (!type) throw new Error('缺少必需参数 type');
    const manifest = await this.widgets.getManifest(type, boardId);
    if (!manifest) {
      const available = (await this.widgets.listManifests(boardId)).map((m) => m.type).join(', ');
      throw new Error(`未找到组件 "${type}"（当前可用：${available}；可用 board_define_widget 现场创建）`);
    }

    const rawProps = args.props;
    if (!rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) {
      throw new Error('props 必须是对象');
    }

    const requestedId = optionalId(args.widgetId);
    const replaceWidgetId = optionalId(args.replaceWidgetId);
    const anchorWidgetId = optionalId(args.anchorWidgetId);
    const normalized = await this.normalizeWidgetProps(
      boardId,
      type,
      rawProps as Record<string, unknown>,
      anchorWidgetId,
    );
    const title = optionalId(args.title) || normalized.defaultTitle || manifest.name;

    let finalId = requestedId || `w-${type.slice(0, 12)}-${crypto.randomBytes(4).toString('hex')}`;
    const saved = await this.store.mutateBoard(boardId, (board) => {
      const now = new Date().toISOString();
      const existing = requestedId ? board.widgets.find((w) => w.id === requestedId) : undefined;
      if (existing && (existing.locked || existing.type === 'ai-chat')) {
        throw new Error('目标组件受保护，不允许修改');
      }

      const replaced = replaceWidgetId
        ? board.widgets.find((w) => w.id === replaceWidgetId)
        : undefined;
      if (replaceWidgetId && !replaced) {
        throw new Error(`未找到要替换的组件：${replaceWidgetId}`);
      }
      if (replaced && (replaced.locked || replaced.type === 'ai-chat')) {
        throw new Error('该组件受保护，不允许替换');
      }

      const fallbackW = normalized.defaultW ?? manifest.defaultSize.w;
      const fallbackH = normalized.defaultH ?? manifest.defaultSize.h;
      const w = Math.max(
        240,
        Math.min(1200, Number(args.width) || existing?.layout.w || fallbackW),
      );
      const h = Math.max(
        160,
        Math.min(1000, Number(args.height) || existing?.layout.h || fallbackH),
      );

      const remainingWidgets = replaced
        ? board.widgets.filter((item) => item.id !== replaced.id)
        : board.widgets;

      const pos = existing
        ? { x: existing.layout.x, y: existing.layout.y }
        : replaced
          ? { x: replaced.layout.x, y: replaced.layout.y }
          : findNonOverlappingPosition(remainingWidgets, w, h, anchorWidgetId);

      const widget: Widget = {
        id: existing ? existing.id : finalId,
        type,
        title,
        layout: {
          x: pos.x,
          y: pos.y,
          w,
          h,
          z: nextZIndex(remainingWidgets),
        },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        createdBy: 'ai',
        data: normalized.data,
      };
      finalId = widget.id;

      const idx = remainingWidgets.findIndex((item) => item.id === finalId);
      const widgets =
        idx >= 0
          ? remainingWidgets.map((item, i) => (i === idx ? widget : item))
          : [...remainingWidgets, widget];
      return { ...board, widgets };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
      focusWidgetId: finalId,
      highlightWidgetId: finalId,
    });

    return textResult({
      ok: true,
      boardId,
      widgetId: finalId,
      type,
      ...(replaceWidgetId ? { replacedWidgetId: replaceWidgetId } : {}),
      revision: saved.revision,
    });
  }

  private async handleDefineWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = requireBoardId(args);
    const type = optionalId(args.type);
    const name = optionalId(args.name);
    const description = optionalId(args.description);
    const code = typeof args.code === 'string' ? args.code : '';
    if (!type || !name || !description || !code.trim()) {
      throw new Error('缺少必需参数：type、name、description、code');
    }

    const chrome: WidgetChrome = args.chrome === 'frameless' ? 'frameless' : 'frame';
    const propsSchema =
      args.propsSchema && typeof args.propsSchema === 'object' && !Array.isArray(args.propsSchema)
        ? (args.propsSchema as Record<string, unknown>)
        : { type: 'object', properties: {} };

    const defined = await this.widgets.defineBoardWidget(boardId, {
      type,
      name,
      description,
      propsSchema,
      code,
      chrome,
      defaultSize:
        args.defaultWidth || args.defaultHeight
          ? { w: Number(args.defaultWidth) || 520, h: Number(args.defaultHeight) || 400 }
          : undefined,
    });

    this.broadcast(boardId, {
      type: 'widget_registry_changed',
      roomKey: boardId,
      widgetType: defined.type,
      scope: 'board',
    });

    if (
      args.initialProps &&
      typeof args.initialProps === 'object' &&
      !Array.isArray(args.initialProps)
    ) {
      const mountResult = await this.handleCallWidget({
        boardId,
        type: defined.type,
        props: args.initialProps,
        title: optionalId(args.title) || defined.name,
        replaceWidgetId: optionalId(args.replaceWidgetId),
        width: args.defaultWidth,
        height: args.defaultHeight,
      });
      if (mountResult.isError) return mountResult;
      const mounted = JSON.parse(mountResult.content[0].text) as Record<string, unknown>;
      return textResult({
        ok: true,
        boardId,
        type: defined.type,
        scope: 'board',
        version: defined.version,
        widgetId: mounted.widgetId,
        revision: mounted.revision,
      });
    }

    return textResult({
      ok: true,
      boardId,
      type: defined.type,
      scope: 'board',
      version: defined.version,
    });
  }

  private async handleGetState(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = requireBoardId(args);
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
        layout: w.layout,
        summary:
          w.type === 'file-preview'
            ? w.data
            : w.type === 'ink-group'
              ? {
                  strokes: ((w as InkGroupWidget).data.strokes ?? []).length,
                  revision: (w as InkGroupWidget).data.revision,
                }
              : undefined,
      })),
    });
  }

  private async handleFocusWidget(args: Record<string, unknown>): Promise<McpToolCallResult> {
    const boardId = requireBoardId(args);
    const widgetId = optionalId(args.widgetId);
    if (!widgetId) throw new Error('widgetId 不能为空');
    const board = await this.store.loadBoard(boardId);
    if (!board.widgets.some((w) => w.id === widgetId)) {
      throw new Error(`白板上未找到组件：${widgetId}`);
    }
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
    const boardId = requireBoardId(args);
    const ids = new Set<string>();
    const single = optionalId(args.widgetId);
    if (single) ids.add(single);
    if (Array.isArray(args.widgetIds)) {
      for (const item of args.widgetIds) {
        const clean = optionalId(item);
        if (clean) ids.add(clean);
      }
    }
    if (ids.size === 0) throw new Error('请提供 widgetId 或 widgetIds');

    const saved = await this.store.mutateBoard(boardId, (board) => {
      for (const id of ids) {
        const target = board.widgets.find((w) => w.id === id);
        if (!target) throw new Error(`未找到组件：${id}`);
        if (target.locked || target.type === 'ai-chat') {
          throw new Error(`组件 ${id} 受保护，不允许删除`);
        }
      }
      return {
        ...board,
        widgets: board.widgets.filter((w) => !ids.has(w.id)),
      };
    });

    this.broadcast(boardId, {
      type: 'board_patch',
      roomKey: boardId,
      board: saved,
    });
    return textResult({
      ok: true,
      boardId,
      removedWidgetIds: Array.from(ids),
      revision: saved.revision,
    });
  }
}
