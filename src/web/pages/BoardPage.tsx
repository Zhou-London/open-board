import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Tooltip,
  toast,
} from "@heroui/react";
import {
  Blocks,
  BookmarkPlus,
  BookOpen,
  ChevronDown,
  FileCode2,
  MessageSquare,
  MoreHorizontal,
  PenLine,
  RefreshCw,
  Shield,
  ShieldCheck,
  StickyNote,
} from "lucide-react";
import { findNonOverlappingPosition, nextZIndex } from "../../core/layout";
import type {
  AiChatWidget as AiChatWidgetType,
  BoardState,
  BoardViewport,
  CardVariant,
  CardWidget as CardWidgetType,
  FilePreviewWidget as FilePreviewWidgetType,
  InkGroupWidget as InkGroupWidgetType,
  PermissionMode,
  PermissionRequestEvent,
  PromoteWidgetRequest,
  SketchStroke,
  Widget,
  WidgetLayout,
  WidgetManifest,
  WidgetType,
  WsEvent,
} from "../../core/types";
import { AppShell, type AppShellOverflowItem } from "../components/AppShell";
import { FramelessWidgetFrame } from "../components/canvas/FramelessWidgetFrame";
import { InfiniteBoard, type FocusWidgetRequest } from "../components/canvas/InfiniteBoard";
import { InkGroupFrame, InkGroupMobileView } from "../components/canvas/InkGroupFrame";
import type { BoardTool, StrokeWidthTier } from "../components/canvas/PaletteWidget";
import { WidgetFrame, type OverflowMenuItem } from "../components/canvas/WidgetFrame";
import { FilePickerModal } from "../components/modals/FilePickerModal";
import { NewCardModal } from "../components/modals/NewCardModal";
import { PermissionModal } from "../components/modals/PermissionModal";
import { PromoteWidgetModal } from "../components/modals/PromoteWidgetModal";
import { WidgetLibraryModal } from "../components/modals/WidgetLibraryModal";
import { AiChatWidget } from "../components/widgets/AiChatWidget";
import { ApiError, api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import {
  getObserveStateLabel,
  getPermissionModeLabel,
  getWidgetTypeLabel,
} from "../lib/labels";
import {
  boundsIntersect,
  computeStrokesBounds,
  renderInkGroupToPngDataUrl,
  shiftStroke,
  strokeHitByEraser,
  useIsDesktopBoard,
} from "../lib/media";
import { useOpenBoardSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";
import { useBoardSocket } from "../lib/ws";
import { WidgetPluginRenderer } from "../widgets/runtime";
import type { WidgetComponentMap, WidgetHost } from "../widgets/sdk";

export interface BoardPageProps {
  boardIdOverride?: string;
  titleOverride?: string;
  backTo?: string;
  backLabel?: string;
  widgets?: WidgetComponentMap;
}

function isInkGroupWidget(w: Widget): w is InkGroupWidgetType {
  return w.type === "ink-group";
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
  return {
    id,
    type: "ink-group",
    title,
    layout: { x: originX, y: originY, w, h, z },
    createdAt,
    updatedAt: new Date().toISOString(),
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
      return <BookOpen className={className} aria-hidden="true" />;
    case "file-preview":
      return <FileCode2 className={className} aria-hidden="true" />;
    case "ink-group":
      return <PenLine className={className} aria-hidden="true" />;
    default:
      return <Blocks className={className} aria-hidden="true" />;
  }
}

export function BoardPage({
  boardIdOverride,
  titleOverride,
  backTo = "/",
  backLabel,
  widgets: customWidgets,
}: BoardPageProps = {}) {
  const params = useParams();
  const boardId = boardIdOverride ?? (params.boardId ? decodeURIComponent(params.boardId) : "");
  const isDesktop = useIsDesktopBoard();
  const { settings } = useOpenBoardSettings();
  const { resolved: theme } = useTheme();
  const { locale, t } = useI18n();

  const [board, setBoard] = useState<BoardState | null>(null);
  const [manifests, setManifests] = useState<WidgetManifest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [fileSyncVersion, setFileSyncVersion] = useState(0);
  const [fullscreenWidgetId, setFullscreenWidgetId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusWidgetRequest | null>(null);
  const [highlightWidgetId, setHighlightWidgetId] = useState<string | null>(null);
  const [activeMobileWidgetId, setActiveMobileWidgetId] = useState<string | null>(null);
  const [mobileSwitcherOpen, setMobileSwitcherOpen] = useState(false);
  const [mobileNewWidgetIds, setMobileNewWidgetIds] = useState<Set<string>>(new Set());
  const [selectedCanvasWidgetId, setSelectedCanvasWidgetId] = useState<string | null>(null);
  const [permissionRequest, setPermissionRequest] =
    useState<PermissionRequestEvent | null>(null);

  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [newCardOpen, setNewCardOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [promotingManifest, setPromotingManifest] = useState<WidgetManifest | null>(null);

  const [activeTool, setActiveTool] = useState<BoardTool>("select");
  const [colorToken, setColorToken] = useState<string>("ink");
  const [sizeTier, setSizeTier] = useState<StrokeWidthTier>("medium");
  const [inkUndoCount, setInkUndoCount] = useState(0);
  const [inkRedoCount, setInkRedoCount] = useState(0);

  const boardRef = useRef<BoardState | null>(null);
  boardRef.current = board;
  const isStreamingRef = useRef(false);
  isStreamingRef.current = isStreaming;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveBoardRef = useRef<BoardState | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const penIdleTimerRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const focusSeqRef = useRef(0);
  const inkUndoStackRef = useRef<InkGroupWidgetType[][]>([]);
  const inkRedoStackRef = useRef<InkGroupWidgetType[][]>([]);

  const manifestMap = useMemo(() => {
    const map = new Map<string, WidgetManifest>();
    for (const m of manifests) map.set(m.type, m);
    return map;
  }, [manifests]);

  const boardLocalManifests = useMemo(
    () => manifests.filter((m) => m.scope === "board"),
    [manifests],
  );

  const requestFocus = useCallback((widgetId: string, targetZoom?: number) => {
    focusSeqRef.current += 1;
    setFocusRequest({ widgetId, seq: focusSeqRef.current, targetZoom });
  }, []);

  const handleFocusHandled = useCallback(() => setFocusRequest(null), []);

  const triggerHighlight = useCallback((widgetId: string | undefined) => {
    if (!widgetId) return;
    setHighlightWidgetId(widgetId);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightWidgetId(null);
      highlightTimerRef.current = null;
    }, 900);
  }, []);

  const loadManifests = useCallback(async () => {
    if (!boardId) return;
    try {
      const res = await api.getBoardWidgets(boardId);
      setManifests(res.widgets);
    } catch {
      // Non-fatal: built-ins still render
    }
  }, [boardId]);

  const loadBoard = useCallback(async () => {
    if (!boardId) return;
    setLoading(true);
    setError(null);
    try {
      const [boardRes, widgetRes] = await Promise.all([
        api.getBoard(boardId),
        api.getBoardWidgets(boardId).catch(() => ({ widgets: [] as WidgetManifest[] })),
      ]);
      const loaded = boardRes.board;
      setBoard(loaded);
      setManifests(widgetRes.widgets);
      const chatWidget = loaded.widgets.find((w) => w.type === "ai-chat");
      setActiveMobileWidgetId(
        (prev) =>
          (prev && loaded.widgets.some((w) => w.id === prev) ? prev : null) ??
          chatWidget?.id ??
          loaded.widgets[0]?.id ??
          null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("board.loadError"));
    } finally {
      setLoading(false);
    }
  }, [boardId, t]);

  useEffect(() => {
    setFullscreenWidgetId(null);
    setPermissionRequest(null);
    setSelectedCanvasWidgetId(null);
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
              ? { ...curr, revision: res.board.revision, updatedAt: res.board.updatedAt }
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
    if (pending) await commitBoardToServer(pending);
  }, [commitBoardToServer]);

  const scheduleBoardSave = useCallback(
    (nextBoard: BoardState) => {
      if (!boardId) return;
      pendingSaveBoardRef.current = nextBoard;
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const snapshot = pendingSaveBoardRef.current;
        pendingSaveBoardRef.current = null;
        if (snapshot) void commitBoardToServer(snapshot);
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
          await api.sendBoardIntent(boardId, {
            intent: "pen_idle_observe",
            sketchWidgetId: target.id,
            sketchRevision: target.data.revision,
            imageBase64: png,
            imageMimeType: "image/png",
          });
        } catch {
          // Silent background observe must never interrupt drawing
        }
      }, delay);
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave],
  );

  const updateAssistantMessage = useCallback(
    (
      messageId: string | undefined,
      updater: (msg: AiChatWidgetType["data"]["messages"][number]) => AiChatWidgetType["data"]["messages"][number],
      createFallback?: () => AiChatWidgetType["data"]["messages"][number],
    ) => {
      setBoard((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          widgets: prev.widgets.map((w) => {
            if (w.type !== "ai-chat") return w;
            const chat = w as AiChatWidgetType;
            const messages = [...chat.data.messages];
            let idx = messageId ? messages.findIndex((m) => m.id === messageId) : -1;
            if (idx === -1) {
              const revIdx = [...messages].reverse().findIndex((m) => m.role === "assistant");
              if (revIdx !== -1) idx = messages.length - 1 - revIdx;
            }
            if (idx >= 0) {
              messages[idx] = updater(messages[idx]);
            } else if (createFallback) {
              messages.push(createFallback());
            } else {
              return w;
            }
            return { ...chat, data: { ...chat.data, messages } };
          }),
        };
      });
    },
    [],
  );

  const handleWsEvent = useCallback(
    (event: WsEvent) => {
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

          const nextIds = new Set(mergedBoard.widgets.map((w) => w.id));
          setFullscreenWidgetId((curr) => (curr && !nextIds.has(curr) ? null : curr));
          setSelectedCanvasWidgetId((curr) => (curr && !nextIds.has(curr) ? null : curr));
          setActiveMobileWidgetId((curr) =>
            curr && nextIds.has(curr)
              ? curr
              : mergedBoard.widgets.find((w) => w.type === "ai-chat")?.id ??
                mergedBoard.widgets[0]?.id ??
                null,
          );

          if (event.focusWidgetId) {
            const focused = mergedBoard.widgets.find((w) => w.id === event.focusWidgetId);
            if (focused) {
              requestFocus(event.focusWidgetId);
              if (!isDesktop && !prevIds.has(event.focusWidgetId)) {
                setMobileNewWidgetIds((curr) => {
                  const next = new Set(curr);
                  next.add(event.focusWidgetId!);
                  return next;
                });
                toast.info(t("board.updatedWidget", { title: focused.title }));
              }
            }
          }
          if (event.highlightWidgetId) triggerHighlight(event.highlightWidgetId);
          break;
        }

        case "widget_registry_changed": {
          if (event.roomKey === boardId || event.roomKey === "global") {
            void loadManifests();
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
                if (chat.data.messages.some((m) => m.id === msgId)) return w;
                return {
                  ...chat,
                  data: {
                    ...chat.data,
                    activeTurnId: event.turnId,
                    messages: [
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

        case "ai_thought_chunk": {
          if (event.roomKey !== boardId) return;
          setIsStreaming(true);
          updateAssistantMessage(
            event.messageId,
            (m) => ({ ...m, thought: event.fullThought, streaming: true }),
            () => ({
              id: event.messageId,
              role: "assistant",
              text: "",
              thought: event.fullThought,
              createdAt: new Date().toISOString(),
              streaming: true,
              toolEvents: [],
            }),
          );
          break;
        }

        case "ai_plan_update": {
          if (event.roomKey !== boardId) return;
          updateAssistantMessage(event.messageId, (m) => ({ ...m, plan: event.entries }));
          break;
        }

        case "ai_chunk": {
          if (event.roomKey !== boardId) return;
          setIsStreaming(true);
          updateAssistantMessage(
            event.messageId,
            (m) => ({ ...m, text: event.fullText, streaming: true }),
            () => ({
              id: event.messageId,
              role: "assistant",
              text: event.fullText,
              createdAt: new Date().toISOString(),
              streaming: true,
              toolEvents: [],
            }),
          );
          break;
        }

        case "ai_tool_event": {
          if (event.roomKey !== boardId) return;
          updateAssistantMessage(event.messageId, (target) => {
            const prevTools = target.toolEvents ?? [];
            const exists = prevTools.some((t) => t.id === event.tool.id);
            const nextTools = exists
              ? prevTools.map((t) => (t.id === event.tool.id ? event.tool : t))
              : [...prevTools, event.tool];
            return { ...target, toolEvents: nextTools };
          });
          if (
            event.tool.status === "completed" &&
            ["edit", "write", "execute"].includes((event.tool.kind ?? "").toLowerCase())
          ) {
            setFileSyncVersion((v) => v + 1);
          }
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
                        ? { ...m, streaming: false, turnDurationMs: event.durationMs ?? m.turnDurationMs }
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
                  w.type === "ink-group" &&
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
          if (!event.roomKey || event.roomKey === boardId) toast.danger(event.message);
          break;
        }
      }
    },
    [
      boardId,
      isDesktop,
      cancelPendingBoardSave,
      requestFocus,
      triggerHighlight,
      loadManifests,
      updateAssistantMessage,
      t,
    ],
  );

  useBoardSocket(boardId || null, handleWsEvent);

  const widgets = board?.widgets ?? [];
  const aiChatWidget = useMemo(
    () => widgets.find((w): w is AiChatWidgetType => w.type === "ai-chat") ?? null,
    [widgets],
  );

  const pushInkHistorySnapshot = useCallback((currBoard: BoardState) => {
    const groups = currBoard.widgets.filter(isInkGroupWidget);
    inkUndoStackRef.current.push(JSON.parse(JSON.stringify(groups)) as InkGroupWidgetType[]);
    if (inkUndoStackRef.current.length > 30) inkUndoStackRef.current.shift();
    inkRedoStackRef.current = [];
    setInkUndoCount(inkUndoStackRef.current.length);
    setInkRedoCount(0);
  }, []);

  const handleViewportCommit = useCallback(
    (viewport: BoardViewport) => mutateBoard((prev) => ({ ...prev, viewport })),
    [mutateBoard],
  );

  const handleBringToFront = useCallback(
    (widgetId: string) => {
      mutateBoard((prev) => {
        const nextZ = nextZIndex(prev.widgets);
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
            ? {
                ...w,
                layout: { ...nextLayout, z: Math.max(w.layout.z ?? 1, nextLayout.z ?? 1) },
                updatedAt: new Date().toISOString(),
              }
            : w,
        ),
      }));
    },
    [mutateBoard],
  );

  const handleUpdateWidgetData = useCallback(
    (widgetId: string, patch: Record<string, unknown>) => {
      mutateBoard((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w) =>
          w.id === widgetId
            ? ({
                ...w,
                updatedAt: new Date().toISOString(),
                data: { ...(w.data as Record<string, unknown>), ...patch },
              } as Widget)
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
      setSelectedCanvasWidgetId((curr) => (curr === widgetId ? null : curr));
    },
    [mutateBoard],
  );

  const handleChangePermissionMode = useCallback(
    (mode: PermissionMode) => {
      mutateBoard((prev) => ({ ...prev, permissionMode: mode }));
      toast.success(
        t("board.permissionSwitched", { mode: getPermissionModeLabel(mode, locale) }),
      );
    },
    [mutateBoard, locale, t],
  );

  const handleBackgroundStrokeComplete = useCallback(
    (boardStroke: SketchStroke) => {
      const current = boardRef.current;
      if (!current) return;
      pushInkHistorySnapshot(current);

      const strokeBounds = computeStrokesBounds([boardStroke]);
      if (!strokeBounds) return;

      const existingGroups = current.widgets.filter(isInkGroupWidget);
      const nearby = existingGroups.find((grp) =>
        boundsIntersect(
          {
            minX: grp.layout.x,
            minY: grp.layout.y,
            maxX: grp.layout.x + grp.layout.w,
            maxY: grp.layout.y + grp.layout.h,
          },
          strokeBounds,
          56,
        ),
      );

      let targetGroupId = "";
      let targetRevision = 1;

      mutateBoard((prev) => {
        const now = new Date().toISOString();
        const nextZ = nextZIndex(prev.widgets);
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

        targetGroupId = `w-ink-${Date.now().toString(36)}`;
        targetRevision = 1;
        const created = packInkGroupFromBoardStrokes(
          targetGroupId,
          t("board.inkNoteTitle", { count: existingGroups.length + 1 }),
          [boardStroke],
          1,
          nextZ,
          now,
        );
        return { ...prev, widgets: [...prev.widgets, created] };
      });

      if (targetGroupId) scheduleInkPenIdleObserve(targetGroupId, targetRevision);
    },
    [mutateBoard, pushInkHistorySnapshot, scheduleInkPenIdleObserve, t],
  );

  const handleBackgroundErasePath = useCallback(
    (eraserPath: [number, number][]) => {
      const current = boardRef.current;
      if (!current) return;
      if (!current.widgets.some(isInkGroupWidget)) return;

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
        (w): w is InkGroupWidgetType => isInkGroupWidget(w) && idSet.has(w.id),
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
        nextZIndex(current.widgets),
        primary.createdAt,
      );
      mutateBoard((prev) => ({
        ...prev,
        widgets: [...prev.widgets.filter((w) => !idSet.has(w.id)), merged],
      }));
      setSelectedCanvasWidgetId(merged.id);
      toast.success(t("board.mergedInk"));
    },
    [mutateBoard, pushInkHistorySnapshot, t],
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
          if (hitSet.has(st.id)) splitGlobal.push(shiftStroke(st, w.layout.x, w.layout.y));
          else kept.push(shiftStroke(st, w.layout.x, w.layout.y));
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
        t("board.splitInkTitle"),
        splitGlobal,
        1,
        nextZIndex(nextWidgets),
        new Date().toISOString(),
      );
      mutateBoard((prev) => ({ ...prev, widgets: [...nextWidgets, created] }));
      setSelectedCanvasWidgetId(newId);
      toast.success(t("board.splitInk"));
    },
    [mutateBoard, pushInkHistorySnapshot, t],
  );

  const handleUndoInk = useCallback(() => {
    const current = boardRef.current;
    if (!current || inkUndoStackRef.current.length === 0) return;
    const prevGroups = inkUndoStackRef.current.pop()!;
    const currGroups = current.widgets.filter(isInkGroupWidget);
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
    const currGroups = current.widgets.filter(isInkGroupWidget);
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
    cancelPenIdleTimer();
    pushInkHistorySnapshot(current);
    mutateBoard((prev) => ({
      ...prev,
      widgets: prev.widgets.filter((w) => w.type !== "ink-group"),
    }));
    setSelectedCanvasWidgetId(null);
  }, [cancelPenIdleTimer, mutateBoard, pushInkHistorySnapshot]);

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
        (w): w is InkGroupWidgetType => w.id === widgetId && isInkGroupWidget(w),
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

      const nextZ = nextZIndex(current!.widgets);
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
        t("board.splitInkSuffix", { title: target.title }),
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
    [mutateBoard, pushInkHistorySnapshot, t],
  );

  const handleAddMobileInk = useCallback(() => {
    const newId = `w-ink-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    mutateBoard((prev) => {
      const inkCount = prev.widgets.filter(isInkGroupWidget).length + 1;
      const pos = findNonOverlappingPosition(prev.widgets, 480, 360);
      const created: InkGroupWidgetType = {
        id: newId,
        type: "ink-group",
        title: t("board.inkNoteTitle", { count: inkCount }),
        layout: { x: pos.x, y: pos.y, w: 480, h: 360, z: nextZIndex(prev.widgets) },
        createdAt: now,
        updatedAt: now,
        createdBy: "user",
        data: { strokes: [], revision: 0 },
      };
      return { ...prev, widgets: [...prev.widgets, created] };
    });
    setActiveMobileWidgetId(newId);
  }, [mutateBoard, t]);

  const handleAddManualCard = useCallback(
    (params: { title: string; markdown: string; variant: CardVariant }) => {
      const newId = `w-card-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      mutateBoard((prev) => {
        const w = params.variant === "annotation" ? 360 : 464;
        const h = params.variant === "annotation" ? 240 : 380;
        const pos = findNonOverlappingPosition(prev.widgets, w, h);
        const card: CardWidgetType = {
          id: newId,
          type: "card",
          title: params.title,
          layout: {
            x: pos.x,
            y: pos.y,
            w,
            h,
            z: nextZIndex(prev.widgets),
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
      if (isDesktop) requestFocus(newId);
      else setActiveMobileWidgetId(newId);
      toast.success(t("board.addedCard"));
    },
    [mutateBoard, isDesktop, requestFocus, t],
  );

  const handlePinFile = useCallback(
    async (relPath: string) => {
      if (!boardId) return;
      const newId = `w-file-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      mutateBoard((prev) => {
        const pos = findNonOverlappingPosition(prev.widgets, 560, 460);
        const widget: FilePreviewWidgetType = {
          id: newId,
          type: "file-preview",
          title: relPath,
          layout: {
            x: pos.x,
            y: pos.y,
            w: 560,
            h: 460,
            z: nextZIndex(prev.widgets),
          },
          createdAt: now,
          updatedAt: now,
          createdBy: "user",
          data: { relPath },
        };
        return { ...prev, widgets: [...prev.widgets, widget] };
      });
      if (isDesktop) requestFocus(newId);
      else setActiveMobileWidgetId(newId);
      toast.success(t("board.pinnedFile", { path: relPath }));
    },
    [boardId, mutateBoard, isDesktop, requestFocus, t],
  );

  const handlePromoteWidget = useCallback(
    async (sourceType: string, payload: PromoteWidgetRequest) => {
      if (!boardId) return;
      const res = await api.promoteBoardWidget(boardId, sourceType, payload);
      await loadManifests();
      toast.success(t("promote.success", { name: res.widget.name }));
    },
    [boardId, loadManifests, t],
  );

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!boardId) return;
      cancelPenIdleTimer();
      await flushPendingBoardSave();
      await api.sendBoardIntent(boardId, { intent: "chat", text });
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave],
  );

  const handleSendVoice = useCallback(
    async (audioBase64: string, mimeType: string) => {
      if (!boardId) return;
      cancelPenIdleTimer();
      await flushPendingBoardSave();
      await api.sendBoardIntent(boardId, {
        intent: "chat",
        audioBase64,
        audioMimeType: mimeType,
      });
    },
    [boardId, cancelPenIdleTimer, flushPendingBoardSave],
  );

  const handleCancelTurn = useCallback(async () => {
    if (!boardId) return;
    try {
      await api.cancelBoardTurn(boardId);
      setIsStreaming(false);
    } catch {
      // Ignore cancel errors
    }
  }, [boardId]);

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

  const buildWidgetHost = useCallback(
    (widget: Widget): WidgetHost => ({
      boardId,
      widgetId: widget.id,
      theme,
      locale,
      isFullscreen: fullscreenWidgetId === widget.id,
      fileSyncVersion,
      updateData: (patch) => handleUpdateWidgetData(widget.id, patch),
      readFile: (relPath, startLine, endLine) =>
        api.readBoardFile(boardId, relPath, startLine, endLine),
      notify: (message, status = "default") => {
        if (status === "success") toast.success(message);
        else if (status === "warning") toast.warning(message);
        else if (status === "danger") toast.danger(message);
        else toast.info(message);
      },
    }),
    [boardId, theme, locale, fullscreenWidgetId, fileSyncVersion, handleUpdateWidgetData],
  );

  const buildWidgetOverflow = (widget: Widget): OverflowMenuItem[] => {
    const items: OverflowMenuItem[] = [];
    const manifest = manifestMap.get(widget.type);
    if (manifest?.scope === "board") {
      items.push({
        id: "promote-widget",
        label: t("widget.saveToLibrary"),
        onAction: () => setPromotingManifest(manifest),
      });
    }
    if (isInkGroupWidget(widget)) {
      items.push({
        id: "export-png",
        label: t("common.exportImage"),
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
    return items;
  };

  const renderWidgetHeaderExtra = (widget: Widget) => {
    const manifest = manifestMap.get(widget.type);
    if (manifest?.scope !== "board") return null;
    return (
      <div className="flex items-center gap-1.5">
        <Chip size="sm" variant="soft" color="warning">
          <Chip.Label className="text-xs">{t("common.temporary")}</Chip.Label>
        </Chip>
        <Tooltip delay={400}>
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={t("widget.saveToLibrary")}
            data-testid={`promote-${widget.type}`}
            onPress={() => setPromotingManifest(manifest)}
          >
            <BookmarkPlus className="size-4 text-accent" aria-hidden="true" />
          </Button>
          <Tooltip.Content>
            <p>{t("widget.saveToLibrary")}</p>
          </Tooltip.Content>
        </Tooltip>
      </div>
    );
  };

  const renderWidgetBody = (widget: Widget) => {
    if (widget.type === "ai-chat") {
      return (
        <AiChatWidget
          widget={widget as AiChatWidgetType}
          isStreaming={isStreaming}
          permissionMode={board?.permissionMode ?? settings.defaultPermissionMode}
          onChangePermissionMode={handleChangePermissionMode}
          onSendMessage={handleSendMessage}
          onSendVoice={handleSendVoice}
          onCancelTurn={handleCancelTurn}
        />
      );
    }

    if (widget.type === "ink-group") {
      return (
        <InkGroupMobileView
          widget={widget as InkGroupWidgetType}
          onUpdateData={(nextData) => handleUpdateInkData(widget.id, nextData)}
        />
      );
    }

    return (
      <WidgetPluginRenderer
        widget={widget}
        manifest={manifestMap.get(widget.type)}
        host={buildWidgetHost(widget)}
        widgets={customWidgets}
      />
    );
  };

  const permissionMode = board?.permissionMode ?? settings.defaultPermissionMode;
  const observeState = aiChatWidget?.data.observeState ?? "idle";
  const observeLabel =
    settings.autoObserveOnPenIdle && observeState !== "idle"
      ? getObserveStateLabel(observeState, locale)
      : "";

  const resolveWidgetTitle = (w: Widget) =>
    w.type === "ai-chat" && (!w.title || w.title === "AI 对话" || w.title === "AI Chat")
      ? t("widget.aiChat")
      : w.title || getWidgetTypeLabel(w.type, locale, manifestMap);

  const boardOverflowItems: AppShellOverflowItem[] = [
    {
      id: "add-card",
      label: t("board.menuAddCard"),
      onAction: () => setNewCardOpen(true),
    },
    {
      id: "open-file",
      label: t("board.menuOpenFile"),
      onAction: () => setFilePickerOpen(true),
    },
    {
      id: "widget-library",
      label:
        boardLocalManifests.length > 0
          ? t("board.menuLibraryWithTemp", { count: boardLocalManifests.length })
          : t("board.menuLibrary"),
      onAction: () => setLibraryOpen(true),
    },
    {
      id: "toggle-permission",
      label: permissionMode === "auto" ? t("board.menuSwitchToAsk") : t("board.menuSwitchToAuto"),
      onAction: () => handleChangePermissionMode(permissionMode === "auto" ? "ask" : "auto"),
    },
  ];

  const headerActions = board ? (
    <div className="flex items-center gap-1">
      <Tooltip delay={400}>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t("home.openLibrary")}
          data-testid="board-library-btn"
          onPress={() => setLibraryOpen(true)}
        >
          <Blocks className="size-4" aria-hidden="true" />
          <span className="hidden md:inline">{t("home.library")}</span>
          {boardLocalManifests.length > 0 ? (
            <Chip size="sm" variant="soft" color="warning">
              <Chip.Label className="font-mono text-xs tabular-nums">
                {boardLocalManifests.length}
              </Chip.Label>
            </Chip>
          ) : null}
        </Button>
        <Tooltip.Content>
          <p>{t("board.libraryTooltip")}</p>
        </Tooltip.Content>
      </Tooltip>

      <Dropdown>
        <Button isIconOnly variant="ghost" size="sm" aria-label={t("board.menuLabel")}>
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </Button>
        <Dropdown.Popover placement="bottom end" className="min-w-48">
          <Dropdown.Menu
            onAction={(key) => {
              boardOverflowItems.find((item) => item.id === String(key))?.onAction();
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
    </div>
  ) : null;

  const activeMobileWidget =
    widgets.find((w) => w.id === activeMobileWidgetId) ?? aiChatWidget ?? widgets[0] ?? null;

  const activeMobileIndex = activeMobileWidget
    ? Math.max(0, widgets.findIndex((w) => w.id === activeMobileWidget.id))
    : 0;
  const hasOtherUnreadMobileWidget =
    activeMobileWidget !== null &&
    Array.from(mobileNewWidgetIds).some((id) => id !== activeMobileWidget.id);

  const mobileSwitcherTrigger = activeMobileWidget ? (
    <Popover isOpen={mobileSwitcherOpen} onOpenChange={setMobileSwitcherOpen}>
      <Button
        variant="tertiary"
        size="sm"
        aria-label={t("board.mobileSwitcherLabel")}
        data-mobile-widget-switcher="true"
        className="max-w-full min-w-0 justify-start px-2.5 gap-1.5"
      >
        {renderWidgetTypeIcon(activeMobileWidget.type, "size-4 shrink-0 text-muted")}
        <span className="truncate font-medium text-foreground">
          {resolveWidgetTitle(activeMobileWidget)}
        </span>
        <span className="font-mono text-xs text-muted tabular-nums shrink-0">
          {activeMobileIndex + 1}/{widgets.length}
        </span>
        {hasOtherUnreadMobileWidget ? (
          <span
            className="h-2 w-2 rounded-full bg-accent shrink-0"
            aria-label={t("board.mobileHasNew")}
          />
        ) : null}
        <ChevronDown
          className={`size-3.5 text-muted shrink-0 studio-motion ${
            mobileSwitcherOpen ? "rotate-180" : "rotate-0"
          }`}
          aria-hidden="true"
        />
      </Button>

      <Popover.Content placement="bottom start" className="w-[min(calc(100vw-24px),22rem)] p-0">
        <Popover.Dialog aria-label={t("board.mobileWidgetList")} className="p-2 flex flex-col gap-2">
          <div className="px-2 pt-1 flex items-center justify-between gap-2">
            <Popover.Heading className="text-xs font-medium text-muted m-0">
              {t("board.mobileWidgetHeading")}
            </Popover.Heading>
            <Chip size="sm" variant="soft" color="default">
              <Chip.Label className="font-mono text-xs tabular-nums">
                {t("board.mobileWidgetCount", { count: widgets.length })}
              </Chip.Label>
            </Chip>
          </div>

          <ListBox
            aria-label={t("board.mobileSwitcherLabel")}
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
            {widgets.map((w) => {
              const isSelected = w.id === activeMobileWidget.id;
              const isNew = mobileNewWidgetIds.has(w.id);
              const title = resolveWidgetTitle(w);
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
                    {isNew ? (
                      <span
                        className="h-2 w-2 rounded-full bg-accent shrink-0"
                        aria-label={t("board.mobileNew")}
                      />
                    ) : null}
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
              <span className="text-xs">{t("board.mobileAddCard")}</span>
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
              <span className="text-xs">{t("board.mobileAddFile")}</span>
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
              <span className="text-xs">{t("board.mobileAddInk")}</span>
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  ) : null;

  const resolvedTitle = titleOverride || board?.title || t("board.defaultTitle");
  const resolvedBackLabel = backLabel ?? t("board.backToSessions");

  return (
    <AppShell
      title={resolvedTitle}
      backTo={backTo}
      backLabel={resolvedBackLabel}
      headerMeta={
        board ? (
          <>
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
                <span>
                  {permissionMode === "auto"
                    ? t("board.permissionAutoChip")
                    : t("board.permissionAskChip")}
                </span>
              </Chip.Label>
            </Chip>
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
        <div className="flex flex-col gap-6" aria-busy="true" aria-label={t("board.loading")}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Skeleton className="h-96 w-full rounded-3xl" />
            <Skeleton className="h-96 w-full rounded-3xl" />
          </div>
        </div>
      ) : error ? (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col gap-4">
            <Alert.Title>{t("board.loadErrorTitle")}</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
            <div>
              <Button variant="primary" onPress={() => void loadBoard()}>
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>{t("common.reload")}</span>
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      ) : board ? (
        <div className="flex-1 min-h-0 flex flex-col relative overflow-clip">
          {isDesktop ? (
            <InfiniteBoard
              boardKey={board.boardId}
              viewport={board.viewport}
              widgets={widgets}
              focusRequest={focusRequest}
              penOnly={settings.penOnly}
              activeTool={activeTool}
              colorToken={colorToken}
              sizeTier={sizeTier}
              canUndoInk={inkUndoCount > 0}
              canRedoInk={inkRedoCount > 0}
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
              onClearSelection={() => setSelectedCanvasWidgetId(null)}
              onBackgroundStrokeComplete={handleBackgroundStrokeComplete}
              onBackgroundErasePath={handleBackgroundErasePath}
              onLassoMerge={handleLassoMerge}
              onLassoSplit={handleLassoSplit}
            >
              {({ zoom }) => (
                <>
                  {widgets.map((widget) => {
                    if (widget.type === "ink-group") {
                      return (
                        <InkGroupFrame
                          key={widget.id}
                          widget={widget as InkGroupWidgetType}
                          zoom={zoom}
                          isSelected={selectedCanvasWidgetId === widget.id}
                          isFullscreen={fullscreenWidgetId === widget.id}
                          isHighlighted={highlightWidgetId === widget.id}
                          isInteractiveSelect={activeTool === "select"}
                          onSelect={() => setSelectedCanvasWidgetId(widget.id)}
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

                    const manifest = manifestMap.get(widget.type);
                    if (manifest?.chrome === "frameless") {
                      return (
                        <FramelessWidgetFrame
                          key={widget.id}
                          widget={widget}
                          zoom={zoom}
                          isSelected={selectedCanvasWidgetId === widget.id}
                          isFullscreen={fullscreenWidgetId === widget.id}
                          isHighlighted={highlightWidgetId === widget.id}
                          isInteractiveSelect={activeTool === "select"}
                          overflowItems={buildWidgetOverflow(widget)}
                          onSelect={() => setSelectedCanvasWidgetId(widget.id)}
                          onToggleFullscreen={() =>
                            setFullscreenWidgetId((curr) =>
                              curr === widget.id ? null : widget.id,
                            )
                          }
                          onBringToFront={() => handleBringToFront(widget.id)}
                          onLayoutCommit={(nextLayout) => handleLayoutChange(widget.id, nextLayout)}
                          onRemove={() => handleRemoveWidget(widget.id)}
                        >
                          {renderWidgetBody(widget)}
                        </FramelessWidgetFrame>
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
                        onRemove={
                          widget.type === "ai-chat"
                            ? undefined
                            : () => handleRemoveWidget(widget.id)
                        }
                        overflowItems={buildWidgetOverflow(widget)}
                        headerExtra={renderWidgetHeaderExtra(widget)}
                      >
                        {renderWidgetBody(widget)}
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
                  onRemove={
                    activeMobileWidget.type === "ai-chat"
                      ? undefined
                      : () => handleRemoveWidget(activeMobileWidget.id)
                  }
                  overflowItems={buildWidgetOverflow(activeMobileWidget)}
                  headerLeft={mobileSwitcherTrigger}
                  headerExtra={renderWidgetHeaderExtra(activeMobileWidget)}
                >
                  {renderWidgetBody(activeMobileWidget)}
                </WidgetFrame>
              ) : null}
            </div>
          )}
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

      <PromoteWidgetModal
        manifest={promotingManifest}
        onClose={() => setPromotingManifest(null)}
        onPromote={handlePromoteWidget}
      />

      <WidgetLibraryModal
        isOpen={libraryOpen}
        boardId={boardId}
        boardLocalWidgets={boardLocalManifests}
        onClose={() => setLibraryOpen(false)}
        onPromoteRequest={(m) => {
          setLibraryOpen(false);
          setPromotingManifest(m);
        }}
        onChanged={() => void loadManifests()}
      />
    </AppShell>
  );
}
