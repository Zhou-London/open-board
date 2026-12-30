import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useParams } from "react-router-dom";
import {
  Alert,
  Button,
  Chip,
  Dropdown,
  Label,
  ListBox,
  Popover,
  Separator,
  Skeleton,
  toast,
} from "@heroui/react";
import {
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  FileCode2,
  FileText,
  MessageSquare,
  MoreHorizontal,
  PenLine,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  StickyNote,
} from "lucide-react";
import type {
  AiChatWidget as AiChatWidgetType,
  BoardState,
  BoardViewport,
  CardVariant,
  CardWidget as CardWidgetType,
  FilePreviewWidget as FilePreviewWidgetType,
  InkGroupWidget as InkGroupWidgetType,
  InteractiveWebWidget as InteractiveWebWidgetType,
  PermissionMode,
  PermissionRequestEvent,
  SketchStroke,
  SketchWidget as SketchWidgetType,
  SketchWidgetData,
  Widget,
  WidgetLayout,
  WidgetType,
  WsEvent,
} from "../../core/types";
import { AppShell, type AppShellOverflowItem } from "../components/AppShell";
import {
  InfiniteBoard,
  type FocusWidgetRequest,
} from "../components/canvas/InfiniteBoard";
import { InkGroupFrame, InkGroupMobileView } from "../components/canvas/InkGroupFrame";
import type { BoardTool, StrokeWidthTier } from "../components/canvas/PaletteWidget";
import { WidgetFrame, type OverflowMenuItem } from "../components/canvas/WidgetFrame";
import { FilePickerModal } from "../components/modals/FilePickerModal";
import { NewCardModal } from "../components/modals/NewCardModal";
import { PermissionModal } from "../components/modals/PermissionModal";
import { AiChatWidget } from "../components/widgets/AiChatWidget";
import { CardWidget } from "../components/widgets/CardWidget";
import { FilePreviewWidget } from "../components/widgets/FilePreviewWidget";
import { InteractiveWebWidget } from "../components/widgets/InteractiveWebWidget";
import { SketchWidget } from "../components/widgets/SketchWidget";
import { ApiError, api } from "../lib/api";
import { getObserveStateLabel, getWidgetTypeLabel } from "../lib/labels";
import {
  boundsIntersect,
  computeStrokesBounds,
  renderInkGroupToPngDataUrl,
  renderSketchToPngDataUrl,
  shiftStroke,
  strokeHitByEraser,
  useIsDesktopBoard,
} from "../lib/media";
import { useStudioSettings } from "../lib/settings";
import { useStudioSocket } from "../lib/ws";

export interface BoardPagePluginContext {
  board: BoardState;
  isStreaming: boolean;
  setBoard: Dispatch<SetStateAction<BoardState | null>>;
  refreshBoard: () => Promise<void>;
  mutateBoard: (updater: (prev: BoardState) => BoardState, persist?: boolean) => void;
  flushPendingBoardSave: () => Promise<void>;
  requestFocus: (widgetId: string, targetZoom?: number) => void;
  startDrawingFromWidget: () => void;
}

export interface BoardPageProps {
  boardIdOverride?: string;
  titleOverride?: string;
  backTo?: string;
  backLabel?: string;
  headerMeta?: ReactNode;
  slug?: string;
  assetBaseUrl?: string;
  extraOverflowItems?: AppShellOverflowItem[];
  loadBoardOverride?: () => Promise<BoardState>;
  renderCustomWidget?: (
    widget: Widget,
    ctx: { isInteractingBoard: boolean; onStartDrawing: () => void },
  ) => ReactNode;
  renderWidgetHeaderExtra?: (widget: Widget) => ReactNode;
  getWidgetOverflowItems?: (widget: Widget) => OverflowMenuItem[];
  renderBoardOverlay?: (ctx: BoardPagePluginContext) => ReactNode;
  renderExtraModals?: (ctx: BoardPagePluginContext) => ReactNode;
  mobilePopoverHeaderSummary?: ReactNode;
  renderMobileWidgetBadge?: (widget: Widget) => ReactNode;
  onSendChatIntent?: (params: {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
  }) => Promise<void>;
  onSendPenIdleIntent?: (params: {
    sketchWidgetId: string;
    sketchRevision: number;
    imageBase64: string;
    imageMimeType: string;
  }) => Promise<void>;
  onCustomWsEvent?: (
    event: WsEvent,
    ctx: {
      setBoard: Dispatch<SetStateAction<BoardState | null>>;
      refreshBoard: () => Promise<void>;
    },
  ) => void;
  onBoardLoaded?: (board: BoardState) => void;
}

function isInkGroupWidget(w: Widget): w is InkGroupWidgetType {
  return w.type === "ink-group";
}

function isSketchWidget(w: Widget): w is SketchWidgetType {
  return w.type === "sketch";
}

function isFilePreviewWidget(w: Widget): w is FilePreviewWidgetType {
  return w.type === "file-preview";
}

function isInteractiveWebWidget(w: Widget): w is InteractiveWebWidgetType {
  return w.type === "interactive-web";
}

function findNextZ(widgets: Widget[]): number {
  return widgets.reduce((max, w) => Math.max(max, w.layout.z ?? 1), 1) + 1;
}

function packInkGroupFromBoardStrokes(
  id: string,
  title: string,
  boardStrokes: SketchStroke[],
  revision: number,
  z: number,
  createdAt: string,
  lastObservedRevision?: number,
): InkGroupWidgetType {
  const bounds = computeStrokesBounds(boardStrokes) ?? {
    minX: 448,
    minY: 48,
    maxX: 608,
    maxY: 168,
  };
  const pad = 16;
  const originX = Math.floor(bounds.minX - pad);
  const originY = Math.floor(bounds.minY - pad);
  const w = Math.max(96, Math.ceil(bounds.maxX - bounds.minX + pad * 2));
  const h = Math.max(96, Math.ceil(bounds.maxY - bounds.minY + pad * 2));
  const localStrokes = boardStrokes.map((st) => shiftStroke(st, -originX, -originY));
  const now = new Date().toISOString();
  return {
    id,
    type: "ink-group",
    title,
    layout: { x: originX, y: originY, w, h, z },
    createdAt,
    updatedAt: now,
    createdBy: "user",
    data: {
      strokes: localStrokes,
      revision,
      lastObservedRevision,
    },
  };
}

function renderWidgetTypeIcon(type: WidgetType, className = "size-4 shrink-0") {
  switch (type) {
    case "ai-chat":
      return <MessageSquare className={className} aria-hidden="true" />;
    case "card":
    case "knowledge-card":
      return <BookOpen className={className} aria-hidden="true" />;
    case "interactive-web":
      return <Sparkles className={className} aria-hidden="true" />;
    case "file-preview":
      return <FileCode2 className={className} aria-hidden="true" />;
    case "ink-group":
    case "sketch":
      return <PenLine className={className} aria-hidden="true" />;
    case "quiz":
      return <ClipboardCheck className={className} aria-hidden="true" />;
    case "note":
      return <FileText className={className} aria-hidden="true" />;
    default:
      return <StickyNote className={className} aria-hidden="true" />;
  }
}

export function BoardPage({
  boardIdOverride,
  titleOverride,
  backTo = "/",
  backLabel = "返回会话列表",
  headerMeta,
  slug,
  assetBaseUrl,
  extraOverflowItems = [],
  loadBoardOverride,
  renderCustomWidget,
  renderWidgetHeaderExtra,
  getWidgetOverflowItems,
  renderBoardOverlay,
  renderExtraModals,
  mobilePopoverHeaderSummary,
  renderMobileWidgetBadge,
  onSendChatIntent,
  onSendPenIdleIntent,
  onCustomWsEvent,
  onBoardLoaded,
}: BoardPageProps) {
  const params = useParams();
  const boardId = boardIdOverride ?? (params.boardId ? decodeURIComponent(params.boardId) : "");
  const isDesktop = useIsDesktopBoard();
  const { settings } = useStudioSettings();

  const [board, setBoard] = useState<BoardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [fullscreenWidgetId, setFullscreenWidgetId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusWidgetRequest | null>(null);
  const [highlightWidgetId, setHighlightWidgetId] = useState<string | null>(null);
  const [activeMobileWidgetId, setActiveMobileWidgetId] = useState<string | null>(null);
  const [mobileSwitcherOpen, setMobileSwitcherOpen] = useState(false);
  const [mobileNewWidgetIds, setMobileNewWidgetIds] = useState<Set<string>>(new Set());
  const [isWidgetDragging, setIsWidgetDragging] = useState(false);
  const [selectedInkGroupId, setSelectedInkGroupId] = useState<string | null>(null);
  const [permissionRequest, setPermissionRequest] =
    useState<PermissionRequestEvent | null>(null);

  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [newCardOpen, setNewCardOpen] = useState(false);

  // Palette tool state
  const [activeTool, setActiveTool] = useState<BoardTool>("select");
  const [colorToken, setColorToken] = useState<string>("ink");
  const [sizeTier, setSizeTier] = useState<StrokeWidthTier>("medium");
  const [inkUndoCount, setInkUndoCount] = useState(0);
  const [inkRedoCount, setInkRedoCount] = useState(0);

  const boardRef = useRef<BoardState | null>(null);
  boardRef.current = board;
  const isStreamingRef = useRef<boolean>(false);
  isStreamingRef.current = isStreaming;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onBoardLoadedRef = useRef(onBoardLoaded);
  onBoardLoadedRef.current = onBoardLoaded;
  const onCustomWsEventRef = useRef(onCustomWsEvent);
  onCustomWsEventRef.current = onCustomWsEvent;
  const loadBoardOverrideRef = useRef(loadBoardOverride);
  loadBoardOverrideRef.current = loadBoardOverride;

  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveBoardRef = useRef<BoardState | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const penIdleTimerRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const focusSeqRef = useRef<number>(0);
  const inkUndoStackRef = useRef<InkGroupWidgetType[][]>([]);
  const inkRedoStackRef = useRef<InkGroupWidgetType[][]>([]);

  const requestFocus = useCallback((widgetId: string, targetZoom?: number) => {
    focusSeqRef.current += 1;
    setFocusRequest({ widgetId, seq: focusSeqRef.current, targetZoom });
  }, []);

  const handleFocusHandled = useCallback(() => {
    setFocusRequest(null);
  }, []);

  const triggerHighlight = useCallback((widgetId: string | undefined) => {
    if (!widgetId) return;
    setHighlightWidgetId(widgetId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightWidgetId(null);
      highlightTimerRef.current = null;
    }, 900);
  }, []);

  const loadBoard = useCallback(async () => {
    if (!boardId) return;
    setLoading(true);
    setError(null);
    try {
      const loaded = loadBoardOverrideRef.current
        ? await loadBoardOverrideRef.current()
        : (await api.getBoard(boardId)).board;
      setBoard(loaded);
      onBoardLoadedRef.current?.(loaded);
      const visible = loaded.widgets.filter((w) => !w.collapsed);
      const chatWidget = visible.find((w) => w.type === "ai-chat");
      setActiveMobileWidgetId(
        (prev) =>
          (prev && visible.some((w) => w.id === prev) ? prev : null) ??
          chatWidget?.id ??
          visible[0]?.id ??
          null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载白板失败，请重试。");
    } finally {
      setLoading(false);
    }
  }, [boardId]);

  useEffect(() => {
    setFullscreenWidgetId(null);
    setPermissionRequest(null);
    setSelectedInkGroupId(null);
    setMobileNewWidgetIds(new Set());
    inkUndoStackRef.current = [];
    inkRedoStackRef.current = [];
    setInkUndoCount(0);
    setInkRedoCount(0);
    void loadBoard();
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (penIdleTimerRef.current !== null) window.clearTimeout(penIdleTimerRef.current);
    };
  }, [loadBoard]);

  const cancelPendingBoardSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveBoardRef.current = null;
  }, []);

  const commitBoardToServer = useCallback(
    (snapshot: BoardState): Promise<void> => {
      if (!boardId) return Promise.resolve();
      const run = async () => {
        try {
          const expectedRevision = boardRef.current?.revision ?? snapshot.revision;
          const res = await api.updateBoard(boardId, {
            expectedRevision,
            title: snapshot.title,
            permissionMode: snapshot.permissionMode,
            viewport: snapshot.viewport,
            widgets: snapshot.widgets,
          });
          if (boardRef.current) {
            boardRef.current = {
              ...boardRef.current,
              revision: res.board.revision,
              updatedAt: res.board.updatedAt,
            };
          }
          setBoard((curr) =>
            curr
              ? {
                  ...curr,
                  revision: res.board.revision,
                  updatedAt: res.board.updatedAt,
                }
              : res.board,
          );
        } catch (err) {
          if (
            err instanceof ApiError &&
            err.status === 409 &&
            typeof err.body === "object" &&
            err.body !== null &&
            "board" in err.body
          ) {
            const latest = (err.body as { board: BoardState }).board;
            boardRef.current = latest;
            setBoard(latest);
          }
        }
      };
      const chained = saveChainRef.current.then(run, run);
      saveChainRef.current = chained;
      return chained;
    },
    [boardId],
  );

  const flushPendingBoardSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveBoardRef.current;
    pendingSaveBoardRef.current = null;
    if (pending) {
      await commitBoardToServer(pending);
    }
  }, [commitBoardToServer]);

  const scheduleBoardSave = useCallback(
    (nextBoard: BoardState) => {
      if (!boardId) return;
      pendingSaveBoardRef.current = nextBoard;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const snapshot = pendingSaveBoardRef.current;
        pendingSaveBoardRef.current = null;
        if (snapshot) {
          void commitBoardToServer(snapshot);
        }
      }, 360);
    },
    [boardId, commitBoardToServer],
  );

  const mutateBoard = useCallback(
    (updater: (prev: BoardState) => BoardState, persist = true) => {
      const current = boardRef.current;
      if (current) {
        const next = updater(current);
        boardRef.current = next;
        setBoard(next);
        if (persist) scheduleBoardSave(next);
        return;
      }
      setBoard((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        if (persist) scheduleBoardSave(next);
        return next;
      });
    },
    [scheduleBoardSave],
  );

  const cancelPenIdleTimer = useCallback(() => {
    if (penIdleTimerRef.current !== null) {
      window.clearTimeout(penIdleTimerRef.current);
      penIdleTimerRef.current = null;
    }
  }, []);

  const scheduleInkPenIdleObserve = useCallback(
    (inkWidgetId: string, expectedRevision: number) => {
      cancelPenIdleTimer();
      if (!settingsRef.current.autoObserveOnPenIdle || !boardId) return;

      const delay = Math.max(1000, settingsRef.current.penIdleDelayMs || 3000);
      penIdleTimerRef.current = window.setTimeout(async () => {
        penIdleTimerRef.current = null;
        if (!settingsRef.current.autoObserveOnPenIdle || isStreamingRef.current) return;
        const current = boardRef.current;
        if (!current) return;
        const target = current.widgets.find(
          (w): w is InkGroupWidgetType => w.id === inkWidgetId && w.type === "ink-group",
        );
        if (!target || target.data.strokes.length === 0) return;
        if (target.data.revision < expectedRevision) return;
        if ((target.data.lastObservedRevision ?? 0) >= target.data.revision) return;

        const png = renderInkGroupToPngDataUrl(
          target.data.strokes,
          target.layout.w,
          target.layout.h,
          "light",
        );
        if (!png) return;

        try {
          await flushPendingBoardSave();
          if (onSendPenIdleIntent) {
            await onSendPenIdleIntent({
              sketchWidgetId: target.id,
              sketchRevision: target.data.revision,
              imageBase64: png,
              imageMimeType: "image/png",
            });
          } else {
            await api.sendBoardIntent(boardId, {
              intent: "pen_idle_observe",
              sketchWidgetId: target.id,
              sketchRevision: target.data.revision,
              imageBase64: png,
              imageMimeType: "image/png",
            });
          }
        } catch {
          // Silent background observe must never interrupt user flow
        }
      }, delay);
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave, onSendPenIdleIntent],
  );

  // WebSocket handler
  const handleWsEvent = useCallback(
    (event: WsEvent) => {
      onCustomWsEventRef.current?.(event, { setBoard, refreshBoard: loadBoard });

      switch (event.type) {
        case "board_patch": {
          if (event.roomKey !== boardId) return;
          cancelPendingBoardSave();
          const prevBoard = boardRef.current;
          const prevIds = new Set((prevBoard?.widgets ?? []).map((w) => w.id));
          const prevChat = prevBoard?.widgets.find(
            (w): w is AiChatWidgetType => w.type === "ai-chat",
          );
          const inFlightMsgs = prevChat?.data.messages.filter((m) => m.streaming) ?? [];

          const mergedBoard: BoardState =
            inFlightMsgs.length === 0
              ? event.board
              : {
                  ...event.board,
                  widgets: event.board.widgets.map((w) => {
                    if (w.type !== "ai-chat") return w;
                    const chat = w as AiChatWidgetType;
                    const existingIds = new Set(chat.data.messages.map((m) => m.id));
                    const missing = inFlightMsgs.filter((m) => !existingIds.has(m.id));
                    if (missing.length === 0) return w;
                    return {
                      ...chat,
                      data: { ...chat.data, messages: [...chat.data.messages, ...missing] },
                    };
                  }),
                };

          setBoard(mergedBoard);
          if (event.focusWidgetId) {
            const focused = mergedBoard.widgets.find(
              (w) => w.id === event.focusWidgetId && !w.collapsed,
            );
            if (focused) {
              requestFocus(event.focusWidgetId);
              if (!isDesktop && !prevIds.has(event.focusWidgetId)) {
                setMobileNewWidgetIds((curr) => {
                  const next = new Set(curr);
                  next.add(event.focusWidgetId!);
                  return next;
                });
                toast.info(`已生成：${focused.title}`);
              }
            }
          }
          if (event.highlightWidgetId) {
            triggerHighlight(event.highlightWidgetId);
          }
          break;
        }

        case "ai_turn_start": {
          if (event.roomKey !== boardId || event.silent) return;
          setIsStreaming(true);
          const msgId = event.messageId ?? `msg-${event.turnId}`;
          setBoard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              widgets: prev.widgets.map((w) => {
                if (w.type !== "ai-chat") return w;
                const chat = w as AiChatWidgetType;
                const exists = chat.data.messages.some((m) => m.id === msgId);
                return {
                  ...chat,
                  data: {
                    ...chat.data,
                    activeTurnId: event.turnId,
                    messages: exists
                      ? chat.data.messages
                      : [
                          ...chat.data.messages,
                          {
                            id: msgId,
                            role: "assistant",
                            text: "",
                            createdAt: new Date().toISOString(),
                            intent: event.intent,
                            streaming: true,
                            toolEvents: [],
                          },
                        ],
                  },
                };
              }),
            };
          });
          break;
        }

        case "ai_chunk": {
          if (event.roomKey !== boardId) return;
          setIsStreaming(true);
          setBoard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              widgets: prev.widgets.map((w) => {
                if (w.type !== "ai-chat") return w;
                const chat = w as AiChatWidgetType;
                const found = chat.data.messages.some((m) => m.id === event.messageId);
                const messages = found
                  ? chat.data.messages.map((m) =>
                      m.id === event.messageId
                        ? { ...m, text: event.fullText, streaming: true }
                        : m,
                    )
                  : [
                      ...chat.data.messages,
                      {
                        id: event.messageId,
                        role: "assistant" as const,
                        text: event.fullText,
                        createdAt: new Date().toISOString(),
                        streaming: true,
                        toolEvents: [],
                      },
                    ];
                return { ...chat, data: { ...chat.data, messages } };
              }),
            };
          });
          break;
        }

        case "ai_tool_event": {
          if (event.roomKey !== boardId) return;
          setBoard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              widgets: prev.widgets.map((w) => {
                if (w.type !== "ai-chat") return w;
                const chat = w as AiChatWidgetType;
                const messages = [...chat.data.messages];
                const revIdx = [...messages].reverse().findIndex((m) => m.role === "assistant");
                if (revIdx === -1) return w;
                const idx = messages.length - 1 - revIdx;
                const target = messages[idx];
                const prevTools = target.toolEvents ?? [];
                const exists = prevTools.some((t) => t.id === event.tool.id);
                const nextTools = exists
                  ? prevTools.map((t) => (t.id === event.tool.id ? event.tool : t))
                  : [...prevTools, event.tool];
                messages[idx] = { ...target, toolEvents: nextTools };
                return { ...chat, data: { ...chat.data, messages } };
              }),
            };
          });
          break;
        }

        case "ai_turn_end": {
          if (event.roomKey !== boardId) return;
          if (!event.silent) setIsStreaming(false);
          if (event.error) toast.danger(event.error);
          setBoard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              widgets: prev.widgets.map((w) => {
                if (w.type !== "ai-chat") return w;
                const chat = w as AiChatWidgetType;
                return {
                  ...chat,
                  data: {
                    ...chat.data,
                    activeTurnId: null,
                    messages: chat.data.messages.map((m) =>
                      !event.messageId || m.id === event.messageId
                        ? { ...m, streaming: false }
                        : m,
                    ),
                  },
                };
              }),
            };
          });
          break;
        }

        case "observe_status": {
          if (event.roomKey !== boardId) return;
          setBoard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              widgets: prev.widgets.map((w) => {
                if (w.type === "ai-chat") {
                  return {
                    ...(w as AiChatWidgetType),
                    data: { ...(w as AiChatWidgetType).data, observeState: event.state },
                  };
                }
                if (
                  (w.type === "sketch" || w.type === "ink-group") &&
                  event.sketchWidgetId === w.id &&
                  typeof event.revision === "number" &&
                  (event.state === "seen" || event.state === "annotated")
                ) {
                  return {
                    ...w,
                    data: { ...w.data, lastObservedRevision: event.revision },
                  } as Widget;
                }
                return w;
              }),
            };
          });
          break;
        }

        case "permission_request": {
          if (event.roomKey !== boardId && event.roomKey !== "global") return;
          setPermissionRequest(event.request);
          break;
        }

        case "permission_resolved": {
          if (event.roomKey !== boardId && event.roomKey !== "global") return;
          setPermissionRequest((curr) =>
            curr && curr.requestId === event.requestId ? null : curr,
          );
          break;
        }

        case "error": {
          if (!event.roomKey || event.roomKey === boardId) {
            toast.danger(event.message);
          }
          break;
        }
      }
    },
    [boardId, isDesktop, cancelPendingBoardSave, requestFocus, triggerHighlight, loadBoard],
  );

  useStudioSocket(boardId || null, handleWsEvent);

  const visibleWidgets = useMemo(
    () => (board?.widgets ?? []).filter((w) => !w.collapsed),
    [board?.widgets],
  );

  const aiChatWidget = useMemo(
    () => visibleWidgets.find((w): w is AiChatWidgetType => w.type === "ai-chat") ?? null,
    [visibleWidgets],
  );

  const pushInkHistorySnapshot = useCallback((currBoard: BoardState) => {
    const groups = currBoard.widgets.filter((w): w is InkGroupWidgetType => w.type === "ink-group");
    inkUndoStackRef.current.push(JSON.parse(JSON.stringify(groups)) as InkGroupWidgetType[]);
    if (inkUndoStackRef.current.length > 30) inkUndoStackRef.current.shift();
    inkRedoStackRef.current = [];
    setInkUndoCount(inkUndoStackRef.current.length);
    setInkRedoCount(0);
  }, []);

  const handleViewportCommit = useCallback(
    (viewport: BoardViewport) => {
      mutateBoard((prev) => ({ ...prev, viewport }));
    },
    [mutateBoard],
  );

  const handleBringToFront = useCallback(
    (widgetId: string) => {
      mutateBoard((prev) => {
        const nextZ = findNextZ(prev.widgets);
        return {
          ...prev,
          widgets: prev.widgets.map((w) =>
            w.id === widgetId ? { ...w, layout: { ...w.layout, z: nextZ } } : w,
          ),
        };
      }, false);
    },
    [mutateBoard],
  );

  const handleLayoutChange = useCallback(
    (widgetId: string, nextLayout: WidgetLayout) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w) =>
          w.id === widgetId
            ? { ...w, layout: nextLayout, updatedAt: new Date().toISOString() }
            : w,
        ),
      }));
    },
    [mutateBoard],
  );

  const handleRemoveWidget = useCallback(
    (widgetId: string) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.filter((w) => w.id !== widgetId),
      }));
      setFullscreenWidgetId((curr) => (curr === widgetId ? null : curr));
      setSelectedInkGroupId((curr) => (curr === widgetId ? null : curr));
    },
    [mutateBoard],
  );

  const handleChangePermissionMode = useCallback(
    (mode: PermissionMode) => {
      mutateBoard((prev) => ({ ...prev, permissionMode: mode }));
      toast.success(`已切换为「${mode === "auto" ? "自动放行" : "逐项审批"}」权限`);
    },
    [mutateBoard],
  );

  // Freehand Ink handlers
  const handleBackgroundStrokeComplete = useCallback(
    (boardStroke: SketchStroke) => {
      const current = boardRef.current;
      if (!current) return;
      pushInkHistorySnapshot(current);

      const strokeBounds = computeStrokesBounds([boardStroke]);
      if (!strokeBounds) return;

      const existingGroups = current.widgets.filter(
        (w): w is InkGroupWidgetType => w.type === "ink-group" && !w.collapsed,
      );
      const proximity = 56;
      const nearby = existingGroups.find((grp) => {
        const gBox = {
          minX: grp.layout.x,
          minY: grp.layout.y,
          maxX: grp.layout.x + grp.layout.w,
          maxY: grp.layout.y + grp.layout.h,
        };
        return boundsIntersect(gBox, strokeBounds, proximity);
      });

      let targetGroupId = "";
      let targetRevision = 1;

      mutateBoard((prev) => {
        const now = new Date().toISOString();
        const nextZ = findNextZ(prev.widgets);
        if (nearby) {
          const globalStrokes = [
            ...nearby.data.strokes.map((st) => shiftStroke(st, nearby.layout.x, nearby.layout.y)),
            boardStroke,
          ];
          targetGroupId = nearby.id;
          targetRevision = (nearby.data.revision ?? 0) + 1;
          const repacked = packInkGroupFromBoardStrokes(
            nearby.id,
            nearby.title,
            globalStrokes,
            targetRevision,
            nextZ,
            nearby.createdAt,
            nearby.data.lastObservedRevision,
          );
          return {
            ...prev,
            widgets: prev.widgets.map((w) => (w.id === nearby.id ? repacked : w)),
          };
        }

        const inkCount = existingGroups.length + 1;
        targetGroupId = `w-ink-${Date.now().toString(36)}`;
        targetRevision = 1;
        const created = packInkGroupFromBoardStrokes(
          targetGroupId,
          `手绘笔记 ${inkCount}`,
          [boardStroke],
          1,
          nextZ,
          now,
        );
        return { ...prev, widgets: [...prev.widgets, created] };
      });

      if (targetGroupId) {
        scheduleInkPenIdleObserve(targetGroupId, targetRevision);
      }
    },
    [mutateBoard, pushInkHistorySnapshot, scheduleInkPenIdleObserve],
  );

  const handleBackgroundErasePath = useCallback(
    (eraserPath: [number, number][]) => {
      const current = boardRef.current;
      if (!current) return;
      const groups = current.widgets.filter((w): w is InkGroupWidgetType => w.type === "ink-group");
      if (groups.length === 0) return;

      let touched = false;
      const nextWidgets: Widget[] = [];
      for (const w of current.widgets) {
        if (!isInkGroupWidget(w)) {
          nextWidgets.push(w);
          continue;
        }
        const remaining = w.data.strokes.filter(
          (st) => !strokeHitByEraser(st, eraserPath, w.layout.x, w.layout.y, 18),
        );
        if (remaining.length !== w.data.strokes.length) {
          touched = true;
          if (remaining.length > 0) {
            const globalStrokes = remaining.map((st) => shiftStroke(st, w.layout.x, w.layout.y));
            nextWidgets.push(
              packInkGroupFromBoardStrokes(
                w.id,
                w.title,
                globalStrokes,
                (w.data.revision ?? 0) + 1,
                w.layout.z,
                w.createdAt,
                w.data.lastObservedRevision,
              ),
            );
          }
        } else {
          nextWidgets.push(w);
        }
      }
      if (!touched) return;
      pushInkHistorySnapshot(current);
      mutateBoard((prev) => ({ ...prev, widgets: nextWidgets }));
    },
    [mutateBoard, pushInkHistorySnapshot],
  );

  const handleLassoMerge = useCallback(
    (groupIds: string[]) => {
      const current = boardRef.current;
      if (!current || groupIds.length < 2) return;
      const idSet = new Set(groupIds);
      const targets = current.widgets.filter(
        (w): w is InkGroupWidgetType => w.type === "ink-group" && idSet.has(w.id),
      );
      if (targets.length < 2) return;

      pushInkHistorySnapshot(current);
      const allGlobal: SketchStroke[] = [];
      for (const g of targets) {
        for (const st of g.data.strokes) {
          allGlobal.push(shiftStroke(st, g.layout.x, g.layout.y));
        }
      }
      const primary = targets[0];
      const merged = packInkGroupFromBoardStrokes(
        primary.id,
        primary.title,
        allGlobal,
        (primary.data.revision ?? 0) + 1,
        findNextZ(current.widgets),
        primary.createdAt,
      );
      mutateBoard((prev) => ({
        ...prev,
        widgets: [...prev.widgets.filter((w) => !idSet.has(w.id)), merged],
      }));
      setSelectedInkGroupId(merged.id);
      toast.success("已合并手绘组件");
    },
    [mutateBoard, pushInkHistorySnapshot],
  );

  const handleLassoSplit = useCallback(
    (matchedByGroup: Record<string, string[]>) => {
      const current = boardRef.current;
      if (!current) return;
      pushInkHistorySnapshot(current);

      const splitGlobal: SketchStroke[] = [];
      const nextWidgets: Widget[] = [];

      for (const w of current.widgets) {
        if (!isInkGroupWidget(w) || !matchedByGroup[w.id]) {
          nextWidgets.push(w);
          continue;
        }
        const hitSet = new Set(matchedByGroup[w.id]);
        const kept: SketchStroke[] = [];
        for (const st of w.data.strokes) {
          if (hitSet.has(st.id)) {
            splitGlobal.push(shiftStroke(st, w.layout.x, w.layout.y));
          } else {
            kept.push(shiftStroke(st, w.layout.x, w.layout.y));
          }
        }
        if (kept.length > 0) {
          nextWidgets.push(
            packInkGroupFromBoardStrokes(
              w.id,
              w.title,
              kept,
              (w.data.revision ?? 0) + 1,
              w.layout.z,
              w.createdAt,
            ),
          );
        }
      }

      if (splitGlobal.length === 0) return;
      const newId = `w-ink-${Date.now().toString(36)}`;
      const created = packInkGroupFromBoardStrokes(
        newId,
        "拆分的手绘笔记",
        splitGlobal,
        1,
        findNextZ(nextWidgets),
        new Date().toISOString(),
      );
      mutateBoard((prev) => ({ ...prev, widgets: [...nextWidgets, created] }));
      setSelectedInkGroupId(newId);
      toast.success("已拆分为独立手绘组件");
    },
    [mutateBoard, pushInkHistorySnapshot],
  );

  const handleUndoInk = useCallback(() => {
    const current = boardRef.current;
    if (!current || inkUndoStackRef.current.length === 0) return;
    const prevGroups = inkUndoStackRef.current.pop()!;
    const currGroups = current.widgets.filter((w): w is InkGroupWidgetType => w.type === "ink-group");
    inkRedoStackRef.current.push(JSON.parse(JSON.stringify(currGroups)) as InkGroupWidgetType[]);
    setInkUndoCount(inkUndoStackRef.current.length);
    setInkRedoCount(inkRedoStackRef.current.length);
    mutateBoard((prev) => ({
      ...prev,
      widgets: [...prev.widgets.filter((w) => w.type !== "ink-group"), ...prevGroups],
    }));
  }, [mutateBoard]);

  const handleRedoInk = useCallback(() => {
    const current = boardRef.current;
    if (!current || inkRedoStackRef.current.length === 0) return;
    const nextGroups = inkRedoStackRef.current.pop()!;
    const currGroups = current.widgets.filter((w): w is InkGroupWidgetType => w.type === "ink-group");
    inkUndoStackRef.current.push(JSON.parse(JSON.stringify(currGroups)) as InkGroupWidgetType[]);
    setInkUndoCount(inkUndoStackRef.current.length);
    setInkRedoCount(inkRedoStackRef.current.length);
    mutateBoard((prev) => ({
      ...prev,
      widgets: [...prev.widgets.filter((w) => w.type !== "ink-group"), ...nextGroups],
    }));
  }, [mutateBoard]);

  const handleClearAllInk = useCallback(() => {
    const current = boardRef.current;
    if (!current) return;
    pushInkHistorySnapshot(current);
    mutateBoard((prev) => ({
      ...prev,
      widgets: prev.widgets.filter((w) => w.type !== "ink-group"),
    }));
    setSelectedInkGroupId(null);
  }, [mutateBoard, pushInkHistorySnapshot]);

  const handleInkLayoutCommit = useCallback(
    (widgetId: string, nextLayout: WidgetLayout, scaledStrokes?: SketchStroke[]) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w): Widget => {
          if (w.id !== widgetId || !isInkGroupWidget(w)) return w;
          return {
            ...w,
            layout: nextLayout,
            updatedAt: new Date().toISOString(),
            data: scaledStrokes
              ? { ...w.data, strokes: scaledStrokes, revision: (w.data.revision ?? 0) + 1 }
              : w.data,
          };
        }),
      }));
    },
    [mutateBoard],
  );

  const handleUpdateInkData = useCallback(
    (widgetId: string, nextData: InkGroupWidgetType["data"]) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w): Widget =>
          w.id === widgetId && isInkGroupWidget(w)
            ? { ...w, updatedAt: new Date().toISOString(), data: nextData }
            : w,
        ),
      }));
      scheduleInkPenIdleObserve(widgetId, nextData.revision);
    },
    [mutateBoard, scheduleInkPenIdleObserve],
  );

  const handleSplitInkGroup = useCallback(
    (widgetId: string) => {
      const current = boardRef.current;
      const target = current?.widgets.find(
        (w): w is InkGroupWidgetType => w.id === widgetId && w.type === "ink-group",
      );
      if (!target || target.data.strokes.length < 2) return;
      pushInkHistorySnapshot(current!);
      const half = Math.ceil(target.data.strokes.length / 2);
      const firstGlobal = target.data.strokes
        .slice(0, half)
        .map((st) => shiftStroke(st, target.layout.x, target.layout.y));
      const secondGlobal = target.data.strokes
        .slice(half)
        .map((st) => shiftStroke(st, target.layout.x, target.layout.y));

      const nextZ = findNextZ(current!.widgets);
      const updatedFirst = packInkGroupFromBoardStrokes(
        target.id,
        target.title,
        firstGlobal,
        (target.data.revision ?? 0) + 1,
        nextZ,
        target.createdAt,
      );
      const newId = `w-ink-${Date.now().toString(36)}`;
      const createdSecond = packInkGroupFromBoardStrokes(
        newId,
        `${target.title}（拆）`,
        secondGlobal,
        1,
        nextZ + 1,
        new Date().toISOString(),
      );
      mutateBoard((prev) => ({
        ...prev,
        widgets: [
          ...prev.widgets.map((w) => (w.id === target.id ? updatedFirst : w)),
          createdSecond,
        ],
      }));
    },
    [mutateBoard, pushInkHistorySnapshot],
  );

  const handleSketchChange = useCallback(
    (widgetId: string, nextData: SketchWidgetData) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w): Widget =>
          w.id === widgetId && isSketchWidget(w)
            ? { ...w, updatedAt: new Date().toISOString(), data: nextData }
            : w,
        ),
      }));
    },
    [mutateBoard],
  );

  const handleLegacyPenIdle = useCallback(
    async (widgetId: string, revision: number, pngBase64: string) => {
      if (!boardId || isStreamingRef.current) return;
      try {
        await flushPendingBoardSave();
        if (onSendPenIdleIntent) {
          await onSendPenIdleIntent({
            sketchWidgetId: widgetId,
            sketchRevision: revision,
            imageBase64: pngBase64,
            imageMimeType: "image/png",
          });
        } else {
          await api.sendBoardIntent(boardId, {
            intent: "pen_idle_observe",
            sketchWidgetId: widgetId,
            sketchRevision: revision,
            imageBase64: pngBase64,
            imageMimeType: "image/png",
          });
        }
      } catch {
        // silent
      }
    },
    [boardId, flushPendingBoardSave, onSendPenIdleIntent],
  );

  const handleAddMobileInk = useCallback(() => {
    const newId = `w-ink-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    mutateBoard((prev) => {
      const inkCount = prev.widgets.filter((w) => w.type === "ink-group").length + 1;
      const created: InkGroupWidgetType = {
        id: newId,
        type: "ink-group",
        title: `手绘笔记 ${inkCount}`,
        layout: { x: 448, y: 24, w: 480, h: 360, z: findNextZ(prev.widgets) },
        createdAt: now,
        updatedAt: now,
        createdBy: "user",
        data: { strokes: [], revision: 0 },
      };
      return { ...prev, widgets: [...prev.widgets, created] };
    });
    setActiveMobileWidgetId(newId);
  }, [mutateBoard]);

  const handleAddManualCard = useCallback(
    (params: { title: string; markdown: string; variant: CardVariant }) => {
      const newId = `w-card-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      mutateBoard((prev) => {
        const w = params.variant === "annotation" ? 360 : 464;
        const h = params.variant === "annotation" ? 240 : 380;
        const count = prev.widgets.filter((item) => !item.collapsed).length;
        const card: CardWidgetType = {
          id: newId,
          type: "card",
          title: params.title,
          layout: {
            x: 448 + (count % 2) * 32,
            y: 24 + (count % 4) * 32,
            w,
            h,
            z: findNextZ(prev.widgets),
          },
          createdAt: now,
          updatedAt: now,
          createdBy: "user",
          data: {
            variant: params.variant,
            markdown: params.markdown,
          },
        };
        return { ...prev, widgets: [...prev.widgets, card] };
      });
      if (isDesktop) {
        requestFocus(newId);
      } else {
        setActiveMobileWidgetId(newId);
      }
      toast.success("已添加白板卡片");
    },
    [mutateBoard, isDesktop, requestFocus],
  );

  const handlePinFile = useCallback(
    async (relPath: string) => {
      if (!boardId) return;
      const fileData = await api.readBoardFile(boardId, relPath);
      const newId = `w-file-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      mutateBoard((prev) => {
        const count = prev.widgets.filter((item) => !item.collapsed).length;
        const widget: FilePreviewWidgetType = {
          id: newId,
          type: "file-preview",
          title: fileData.relPath,
          layout: {
            x: 448 + (count % 2) * 40,
            y: 24 + (count % 4) * 32,
            w: 560,
            h: 460,
            z: findNextZ(prev.widgets),
          },
          createdAt: now,
          updatedAt: now,
          createdBy: "user",
          data: {
            relPath: fileData.relPath,
            absPath: fileData.absPath,
            language: fileData.language,
            content: fileData.content,
            totalLines: fileData.totalLines,
            startLine: fileData.startLine,
            endLine: fileData.endLine,
            truncated: fileData.truncated,
            updatedAt: now,
          },
        };
        return { ...prev, widgets: [...prev.widgets, widget] };
      });
      if (isDesktop) {
        requestFocus(newId);
      } else {
        setActiveMobileWidgetId(newId);
      }
      toast.success(`已贴出文件：${fileData.relPath}`);
    },
    [boardId, mutateBoard, isDesktop, requestFocus],
  );

  const handleRefreshFileWidget = useCallback(
    async (widget: FilePreviewWidgetType) => {
      if (!boardId) return;
      const fresh = await api.readBoardFile(
        boardId,
        widget.data.relPath,
        widget.data.startLine,
        widget.data.endLine,
      );
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w): Widget =>
          w.id === widget.id && isFilePreviewWidget(w)
            ? {
                ...w,
                updatedAt: new Date().toISOString(),
                data: {
                  ...w.data,
                  content: fresh.content,
                  totalLines: fresh.totalLines,
                  startLine: fresh.startLine,
                  endLine: fresh.endLine,
                  truncated: fresh.truncated,
                  updatedAt: new Date().toISOString(),
                },
              }
            : w,
        ),
      }));
      toast.success("文件内容已刷新");
    },
    [boardId, mutateBoard],
  );

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!boardId) return;
      cancelPenIdleTimer();
      await flushPendingBoardSave();
      if (onSendChatIntent) {
        await onSendChatIntent({ text });
      } else {
        await api.sendBoardIntent(boardId, { intent: "chat", text });
      }
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave, onSendChatIntent],
  );

  const handleSendVoice = useCallback(
    async (audioBase64: string, mimeType: string) => {
      if (!boardId) return;
      cancelPenIdleTimer();
      await flushPendingBoardSave();
      if (onSendChatIntent) {
        await onSendChatIntent({ audioBase64, audioMimeType: mimeType });
      } else {
        await api.sendBoardIntent(boardId, {
          intent: "chat",
          audioBase64,
          audioMimeType: mimeType,
        });
      }
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave, onSendChatIntent],
  );

  const handleCancelTurn = useCallback(async () => {
    if (!boardId) return;
    try {
      await api.cancelBoardTurn(boardId);
      setIsStreaming(false);
    } catch {
      // ignore
    }
  }, [boardId]);

  const handleTelemetry = useCallback(
    (widgetId: string, state: Record<string, unknown>) => {
      if (!boardId) return;
      void api.postBoardTelemetry(boardId, { widgetId, state }).catch(() => {});
    },
    [boardId],
  );

  const handleResolvePermission = useCallback(
    async (requestId: string, decision: "allow_once" | "reject") => {
      await api.resolvePermission(requestId, { decision });
      setPermissionRequest((curr) => (curr && curr.requestId === requestId ? null : curr));
    },
    [],
  );

  const handleFocusChat = useCallback(() => {
    if (aiChatWidget) requestFocus(aiChatWidget.id, 1);
  }, [aiChatWidget, requestFocus]);

  const startDrawingFromWidget = useCallback(() => {
    if (isDesktop) {
      setActiveTool("pen");
      toast.info("画笔已就绪，直接在白板空白处书写推导");
    } else {
      handleAddMobileInk();
    }
  }, [isDesktop, handleAddMobileInk]);

  const buildWidgetOverflow = (widget: Widget): OverflowMenuItem[] => {
    const items: OverflowMenuItem[] = [...(getWidgetOverflowItems?.(widget) ?? [])];
    if (isInkGroupWidget(widget)) {
      items.push({
        id: "export-png",
        label: "导出图片",
        onAction: () => {
          const png = renderInkGroupToPngDataUrl(
            widget.data.strokes,
            widget.layout.w,
            widget.layout.h,
            "light",
          );
          if (!png) return;
          const a = document.createElement("a");
          a.href = png;
          a.download = `${widget.id}.png`;
          a.click();
        },
      });
    }
    if (isSketchWidget(widget)) {
      items.push({
        id: "export-sketch",
        label: "导出图片",
        onAction: () => {
          const png = renderSketchToPngDataUrl(widget.data.strokes, {
            width: 960,
            height: 640,
            background: "paper",
            theme: "light",
          });
          if (!png) return;
          const a = document.createElement("a");
          a.href = png;
          a.download = `${widget.id}.png`;
          a.click();
        },
      });
    }
    return items;
  };

  const renderWidgetBody = (widget: Widget, isInteractingBoard: boolean) => {
    if (renderCustomWidget) {
      const custom = renderCustomWidget(widget, {
        isInteractingBoard,
        onStartDrawing: startDrawingFromWidget,
      });
      if (custom !== null && custom !== undefined) return custom;
    }

    switch (widget.type) {
      case "ai-chat":
        return (
          <AiChatWidget
            widget={widget as AiChatWidgetType}
            slug={slug}
            assetBaseUrl={assetBaseUrl}
            isStreaming={isStreaming}
            permissionMode={board?.permissionMode ?? settings.defaultPermissionMode}
            onChangePermissionMode={handleChangePermissionMode}
            onSendMessage={handleSendMessage}
            onSendVoice={handleSendVoice}
            onCancelTurn={handleCancelTurn}
          />
        );
      case "card":
      case "knowledge-card":
        return (
          <CardWidget
            widget={widget as CardWidgetType}
            slug={slug}
            assetBaseUrl={assetBaseUrl}
          />
        );
      case "interactive-web":
        return isInteractiveWebWidget(widget) ? (
          <InteractiveWebWidget
            widget={widget}
            isInteractingBoard={isInteractingBoard}
            onTelemetry={handleTelemetry}
            onRequestExitFullscreen={() => setFullscreenWidgetId(null)}
          />
        ) : null;
      case "file-preview":
        return (
          <FilePreviewWidget
            widget={widget as FilePreviewWidgetType}
            onRefresh={() => handleRefreshFileWidget(widget as FilePreviewWidgetType)}
          />
        );
      case "sketch":
        return (
          <SketchWidget
            widgetId={widget.id}
            data={(widget as SketchWidgetType).data}
            observeEnabled={settings.autoObserveOnPenIdle}
            onChange={(nextData) => handleSketchChange(widget.id, nextData)}
            onPenIdle={handleLegacyPenIdle}
          />
        );
      case "ink-group":
        return (
          <InkGroupMobileView
            widget={widget as InkGroupWidgetType}
            onUpdateData={(nextData) => handleUpdateInkData(widget.id, nextData)}
          />
        );
      default:
        return (
          <div className="p-4 text-sm text-muted">
            未注册的组件类型：{widget.type}
          </div>
        );
    }
  };

  const permissionMode = board?.permissionMode ?? settings.defaultPermissionMode;
  const observeState = aiChatWidget?.data.observeState ?? "idle";
  const observeLabel =
    settings.autoObserveOnPenIdle && observeState !== "idle"
      ? getObserveStateLabel(observeState)
      : "";

  const boardOverflowItems: AppShellOverflowItem[] = [
    {
      id: "add-card",
      label: "新建卡片 / 便签",
      onAction: () => setNewCardOpen(true),
    },
    {
      id: "open-file",
      label: "贴出代码 / 文件预览",
      onAction: () => setFilePickerOpen(true),
    },
    {
      id: "toggle-permission",
      label: permissionMode === "auto" ? "切换为逐项审批权限" : "切换为自动放行权限",
      onAction: () => handleChangePermissionMode(permissionMode === "auto" ? "ask" : "auto"),
    },
    ...extraOverflowItems,
  ];

  const headerActions = board ? (
    <Dropdown>
      <Button isIconOnly variant="ghost" size="sm" aria-label="白板操作菜单">
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-48">
        <Dropdown.Menu
          onAction={(key) => {
            const id = String(key);
            boardOverflowItems.find((item) => item.id === id)?.onAction();
          }}
        >
          {boardOverflowItems.map((item) => (
            <Dropdown.Item key={item.id} id={item.id} textValue={item.label}>
              <Label>{item.label}</Label>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  ) : null;

  const activeMobileWidget =
    visibleWidgets.find((w) => w.id === activeMobileWidgetId) ??
    aiChatWidget ??
    visibleWidgets[0] ??
    null;

  const activeMobileIndex = activeMobileWidget
    ? Math.max(0, visibleWidgets.findIndex((w) => w.id === activeMobileWidget.id))
    : 0;
  const hasOtherUnreadMobileWidget =
    activeMobileWidget !== null &&
    Array.from(mobileNewWidgetIds).some((id) => id !== activeMobileWidget.id);

  const mobileSwitcherTrigger = activeMobileWidget ? (
    <Popover isOpen={mobileSwitcherOpen} onOpenChange={setMobileSwitcherOpen}>
      <Button
        variant="tertiary"
        size="sm"
        aria-label="切换白板组件"
        data-mobile-widget-switcher="true"
        className="max-w-full min-w-0 justify-start px-2.5 gap-1.5"
      >
        {renderWidgetTypeIcon(activeMobileWidget.type, "size-4 shrink-0 text-muted")}
        <span className="truncate font-medium text-foreground">
          {activeMobileWidget.title || getWidgetTypeLabel(activeMobileWidget.type)}
        </span>
        <span className="font-mono text-xs text-muted tabular-nums shrink-0">
          {activeMobileIndex + 1}/{visibleWidgets.length}
        </span>
        {hasOtherUnreadMobileWidget ? (
          <span className="h-2 w-2 rounded-full bg-accent shrink-0" aria-label="有新组件" />
        ) : null}
        <ChevronDown
          className={`size-3.5 text-muted shrink-0 studio-motion ${
            mobileSwitcherOpen ? "rotate-180" : "rotate-0"
          }`}
          aria-hidden="true"
        />
      </Button>

      <Popover.Content placement="bottom start" className="w-[min(calc(100vw-24px),22rem)] p-0">
        <Popover.Dialog aria-label="白板组件列表" className="p-2 flex flex-col gap-2">
          <div className="px-2 pt-1 flex items-center justify-between gap-2">
            <Popover.Heading className="text-xs font-medium text-muted m-0">
              白板组件
            </Popover.Heading>
            {mobilePopoverHeaderSummary ?? (
              <Chip size="sm" variant="soft" color="default">
                <Chip.Label className="font-mono text-xs tabular-nums">
                  {visibleWidgets.length} 项
                </Chip.Label>
              </Chip>
            )}
          </div>

          <ListBox
            aria-label="选择白板组件"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={new Set([activeMobileWidget.id])}
            onSelectionChange={(keys) => {
              const picked = Array.from(keys)[0];
              if (!picked) return;
              const nextId = String(picked);
              setActiveMobileWidgetId(nextId);
              setMobileSwitcherOpen(false);
              if (mobileNewWidgetIds.has(nextId)) {
                setMobileNewWidgetIds((curr) => {
                  const next = new Set(curr);
                  next.delete(nextId);
                  return next;
                });
              }
            }}
            className="max-h-72 overflow-y-auto flex flex-col gap-1"
          >
            {visibleWidgets.map((w) => {
              const isSelected = w.id === activeMobileWidget.id;
              const isNew = mobileNewWidgetIds.has(w.id);
              const title = w.title || getWidgetTypeLabel(w.type);
              return (
                <ListBox.Item
                  key={w.id}
                  id={w.id}
                  textValue={title}
                  className={isSelected ? "bg-accent-soft/60 text-foreground" : "text-foreground"}
                >
                  <div className="flex items-center justify-between gap-2 w-full min-w-0 py-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={isSelected ? "text-accent" : "text-muted"}>
                        {renderWidgetTypeIcon(w.type, "size-4 shrink-0")}
                      </span>
                      <span className="text-sm font-medium leading-snug line-clamp-2 break-words">
                        {title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isNew ? (
                        <span className="h-2 w-2 rounded-full bg-accent" aria-label="新组件" />
                      ) : null}
                      {renderMobileWidgetBadge?.(w)}
                    </div>
                  </div>
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              );
            })}
          </ListBox>

          <Separator />

          <div className="grid grid-cols-3 gap-1">
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setMobileSwitcherOpen(false);
                setNewCardOpen(true);
              }}
              className="justify-center px-2"
            >
              <StickyNote className="size-4" aria-hidden="true" />
              <span className="text-xs">卡片</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setMobileSwitcherOpen(false);
                setFilePickerOpen(true);
              }}
              className="justify-center px-2"
            >
              <FileCode2 className="size-4" aria-hidden="true" />
              <span className="text-xs">文件</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setMobileSwitcherOpen(false);
                handleAddMobileInk();
              }}
              className="justify-center px-2"
            >
              <PenLine className="size-4" aria-hidden="true" />
              <span className="text-xs">手绘</span>
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  ) : null;

  const pluginCtx: BoardPagePluginContext | null = board
    ? {
        board,
        isStreaming,
        setBoard,
        refreshBoard: loadBoard,
        mutateBoard,
        flushPendingBoardSave,
        requestFocus,
        startDrawingFromWidget,
      }
    : null;

  const resolvedTitle = titleOverride || board?.title || "白板工作区";

  return (
    <AppShell
      title={resolvedTitle}
      backTo={backTo}
      backLabel={backLabel}
      headerMeta={
        board ? (
          <>
            {headerMeta ?? (
              <Chip
                size="sm"
                variant="soft"
                color={permissionMode === "auto" ? "success" : "warning"}
              >
                <Chip.Label className="flex items-center gap-1 text-xs font-normal">
                  {permissionMode === "auto" ? (
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Shield className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{permissionMode === "auto" ? "自动权限" : "逐项审批"}</span>
                </Chip.Label>
              </Chip>
            )}
            {observeLabel ? (
              <Chip
                size="sm"
                variant="soft"
                color={
                  observeState === "annotated"
                    ? "warning"
                    : observeState === "watching"
                      ? "accent"
                      : "default"
                }
              >
                <Chip.Label className="text-xs font-normal">{observeLabel}</Chip.Label>
              </Chip>
            ) : null}
          </>
        ) : null
      }
      headerActions={headerActions}
      mobileOverflowItems={board ? boardOverflowItems : undefined}
      fullBleed={!loading && !error}
    >
      {loading ? (
        <div className="flex flex-col gap-6" aria-busy="true" aria-label="正在加载白板">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Skeleton className="h-96 w-full rounded-3xl" />
            <Skeleton className="h-96 w-full rounded-3xl" />
          </div>
        </div>
      ) : error ? (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col gap-4">
            <Alert.Title>无法加载白板</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
            <div>
              <Button variant="primary" onPress={() => void loadBoard()}>
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>重新加载</span>
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      ) : board ? (
        <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
          {isDesktop ? (
            <InfiniteBoard
              boardKey={board.boardId}
              viewport={board.viewport}
              widgets={visibleWidgets}
              focusRequest={focusRequest}
              penOnly={settings.penOnly}
              activeTool={activeTool}
              colorToken={colorToken}
              sizeTier={sizeTier}
              canUndoInk={inkUndoCount > 0}
              canRedoInk={inkRedoCount > 0}
              collapsedCount={board.widgets.filter((w) => w.collapsed).length}
              onToolChange={setActiveTool}
              onColorChange={setColorToken}
              onCycleSize={() =>
                setSizeTier((curr) =>
                  curr === "thin" ? "medium" : curr === "medium" ? "thick" : "thin",
                )
              }
              onUndoInk={handleUndoInk}
              onRedoInk={handleRedoInk}
              onClearAllInk={handleClearAllInk}
              onFocusHandled={handleFocusHandled}
              onViewportCommit={handleViewportCommit}
              onFocusChat={aiChatWidget ? handleFocusChat : undefined}
              onClearSelection={() => setSelectedInkGroupId(null)}
              onBackgroundStrokeComplete={handleBackgroundStrokeComplete}
              onBackgroundErasePath={handleBackgroundErasePath}
              onLassoMerge={handleLassoMerge}
              onLassoSplit={handleLassoSplit}
            >
              {({ zoom, isBoardPanning }) => (
                <>
                  {visibleWidgets.map((widget) => {
                    if (widget.type === "ink-group") {
                      return (
                        <InkGroupFrame
                          key={widget.id}
                          widget={widget as InkGroupWidgetType}
                          zoom={zoom}
                          isSelected={selectedInkGroupId === widget.id}
                          isFullscreen={fullscreenWidgetId === widget.id}
                          isHighlighted={highlightWidgetId === widget.id}
                          isInteractiveSelect={activeTool === "select"}
                          onSelect={() => setSelectedInkGroupId(widget.id)}
                          onToggleFullscreen={() =>
                            setFullscreenWidgetId((curr) =>
                              curr === widget.id ? null : widget.id,
                            )
                          }
                          onBringToFront={() => handleBringToFront(widget.id)}
                          onLayoutCommit={(nextLayout, scaled) =>
                            handleInkLayoutCommit(widget.id, nextLayout, scaled)
                          }
                          onUpdateData={(nextData) => handleUpdateInkData(widget.id, nextData)}
                          onSplit={() => handleSplitInkGroup(widget.id)}
                          onRemove={() => handleRemoveWidget(widget.id)}
                        />
                      );
                    }

                    return (
                      <WidgetFrame
                        key={widget.id}
                        widget={widget}
                        mode="board"
                        zoom={zoom}
                        isHighlighted={highlightWidgetId === widget.id}
                        isFullscreen={fullscreenWidgetId === widget.id}
                        onToggleFullscreen={() =>
                          setFullscreenWidgetId((curr) =>
                            curr === widget.id ? null : widget.id,
                          )
                        }
                        onBringToFront={() => handleBringToFront(widget.id)}
                        onLayoutChange={(nextLayout) => handleLayoutChange(widget.id, nextLayout)}
                        onInteractChange={setIsWidgetDragging}
                        onRemove={
                          widget.type === "ai-chat"
                            ? undefined
                            : () => handleRemoveWidget(widget.id)
                        }
                        overflowItems={buildWidgetOverflow(widget)}
                        headerExtra={renderWidgetHeaderExtra?.(widget)}
                      >
                        {renderWidgetBody(widget, isBoardPanning || isWidgetDragging)}
                      </WidgetFrame>
                    );
                  })}
                </>
              )}
            </InfiniteBoard>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {activeMobileWidget ? (
                <WidgetFrame
                  key={activeMobileWidget.id}
                  widget={activeMobileWidget}
                  mode="mobile"
                  zoom={1}
                  isHighlighted={highlightWidgetId === activeMobileWidget.id}
                  isFullscreen={fullscreenWidgetId === activeMobileWidget.id}
                  onToggleFullscreen={() =>
                    setFullscreenWidgetId((curr) =>
                      curr === activeMobileWidget.id ? null : activeMobileWidget.id,
                    )
                  }
                  onBringToFront={() => {}}
                  onLayoutChange={() => {}}
                  onInteractChange={() => {}}
                  onRemove={
                    activeMobileWidget.type === "ai-chat"
                      ? undefined
                      : () => handleRemoveWidget(activeMobileWidget.id)
                  }
                  overflowItems={buildWidgetOverflow(activeMobileWidget)}
                  headerLeft={mobileSwitcherTrigger}
                  headerExtra={renderWidgetHeaderExtra?.(activeMobileWidget)}
                >
                  {renderWidgetBody(activeMobileWidget, false)}
                </WidgetFrame>
              ) : null}
            </div>
          )}

          {pluginCtx && renderBoardOverlay ? renderBoardOverlay(pluginCtx) : null}
        </div>
      ) : null}

      <PermissionModal request={permissionRequest} onResolve={handleResolvePermission} />

      <FilePickerModal
        isOpen={filePickerOpen}
        boardId={boardId}
        onClose={() => setFilePickerOpen(false)}
        onPickFile={handlePinFile}
      />

      <NewCardModal
        isOpen={newCardOpen}
        onClose={() => setNewCardOpen(false)}
        onCreate={handleAddManualCard}
      />

      {pluginCtx && renderExtraModals ? renderExtraModals(pluginCtx) : null}
    </AppShell>
  );
}
