import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Button,
  ButtonGroup,
  Dropdown,
  Label,
  Separator,
  Toolbar,
  Tooltip,
} from "@heroui/react";
import { getStroke } from "perfect-freehand";
import { MessageSquare, Minus, MoreHorizontal, Plus } from "lucide-react";
import type { BoardViewport, InkGroupWidget, SketchStroke, Widget } from "@open-board/core";
import {
  PaletteWidget,
  STROKE_SIZE_BY_TIER,
  type BoardTool,
  type StrokeWidthTier,
} from "@/components/canvas/PaletteWidget";
import {
  getSvgPathFromStroke,
  resolveStrokeColor,
  strokeIntersectsLasso,
} from "@/lib/media";
import { useTheme } from "@/lib/theme";

export interface FocusWidgetRequest {
  widgetId: string;
  seq: number;
  targetZoom?: number;
}

export interface LassoMatch {
  polygon: [number, number][];
  centroid: { x: number; y: number };
  matchedByGroup: Record<string, string[]>;
  groupIds: string[];
  totalStrokes: number;
  canMerge: boolean;
  canSplit: boolean;
}

interface InfiniteBoardProps {
  boardKey: string;
  viewport: BoardViewport;
  widgets: Widget[];
  focusRequest: FocusWidgetRequest | null;
  penOnly: boolean;
  activeTool: BoardTool;
  colorToken: string;
  sizeTier: StrokeWidthTier;
  canUndoInk: boolean;
  canRedoInk: boolean;
  collapsedCount: number;
  onToolChange: (tool: BoardTool) => void;
  onColorChange: (token: string) => void;
  onCycleSize: () => void;
  onUndoInk: () => void;
  onRedoInk: () => void;
  onClearAllInk: () => void;
  onFocusHandled: () => void;
  onViewportCommit: (viewport: BoardViewport) => void;
  onFocusChat?: () => void;
  onOpenCollapsed?: () => void;
  onClearSelection: () => void;
  onBackgroundStrokeComplete: (boardStroke: SketchStroke) => void;
  onBackgroundErasePath: (eraserPath: [number, number][]) => void;
  onLassoMerge: (groupIds: string[]) => void;
  onLassoSplit: (matchedByGroup: Record<string, string[]>) => void;
  children: (ctx: { zoom: number; isBoardPanning: boolean }) => ReactNode;
}

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.8;
const MINIMIZED_WIDGET_HEIGHT = 48;

let cachedSupportsCssZoom: boolean | null = null;

/**
 * Detects whether the browser implements standardized CSS `zoom` geometry
 * (Chrome, Edge, Firefox 126+, Safari 26.4+ where getBoundingClientRect reflects zoom).
 */
function supportsStandardCssZoom(): boolean {
  if (cachedSupportsCssZoom !== null) return cachedSupportsCssZoom;
  if (typeof document === "undefined" || !document.body) return false;
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;left:-9999px;top:-9999px;width:10px;height:10px;zoom:2;visibility:hidden;pointer-events:none;";
  document.body.appendChild(probe);
  const rect = probe.getBoundingClientRect();
  probe.remove();
  cachedSupportsCssZoom = Math.abs(rect.width - 20) < 0.5;
  return cachedSupportsCssZoom;
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 1000) / 1000));
}

function hasScrollableAncestorWithin(
  target: HTMLElement,
  boundary: HTMLElement,
): boolean {
  let el: HTMLElement | null = target;
  while (el && el !== boundary) {
    if (el.scrollHeight > el.clientHeight + 2) {
      const overflowY = window.getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

export function InfiniteBoard({
  boardKey,
  viewport,
  widgets,
  focusRequest,
  penOnly,
  activeTool,
  colorToken,
  sizeTier,
  canUndoInk,
  canRedoInk,
  collapsedCount,
  onToolChange,
  onColorChange,
  onCycleSize,
  onUndoInk,
  onRedoInk,
  onClearAllInk,
  onFocusHandled,
  onViewportCommit,
  onFocusChat,
  onOpenCollapsed,
  onClearSelection,
  onBackgroundStrokeComplete,
  onBackgroundErasePath,
  onLassoMerge,
  onLassoSplit,
  children,
}: InfiniteBoardProps) {
  const { resolved: theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canUseCssZoom = useMemo(() => supportsStandardCssZoom(), []);
  const resolveNativeZoom = useCallback(
    (z: number) => (canUseCssZoom ? Math.max(1, z) : 1),
    [canUseCssZoom],
  );
  const [localViewport, setLocalViewport] = useState<BoardViewport>(viewport);
  const [nativeZoom, setNativeZoom] = useState<number>(() =>
    resolveNativeZoom(viewport.zoom),
  );
  const [smoothPan, setSmoothPan] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [liveStroke, setLiveStroke] = useState<SketchStroke | null>(null);
  const [lassoPoints, setLassoPoints] = useState<[number, number][] | null>(null);
  const [lassoMatch, setLassoMatch] = useState<LassoMatch | null>(null);

  const localViewportRef = useRef<BoardViewport>(localViewport);
  localViewportRef.current = localViewport;
  const widgetsRef = useRef<Widget[]>(widgets);
  widgetsRef.current = widgets;
  const onViewportCommitRef = useRef(onViewportCommit);
  onViewportCommitRef.current = onViewportCommit;
  const onFocusHandledRef = useRef(onFocusHandled);
  onFocusHandledRef.current = onFocusHandled;

  const smoothTimerRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const lastHandledFocusSeqRef = useRef<number>(0);
  const lastSyncedBoardKeyRef = useRef<string>(boardKey);

  const activePointerRef = useRef<
    | {
        mode: "pan";
        pointerId: number;
        startX: number;
        startY: number;
        vx: number;
        vy: number;
      }
    | {
        mode: "draw";
        pointerId: number;
        stroke: SketchStroke;
      }
    | {
        mode: "erase";
        pointerId: number;
        points: [number, number][];
      }
    | {
        mode: "lasso";
        pointerId: number;
        points: [number, number][];
      }
    | null
  >(null);

  const clearSmoothTimer = useCallback(() => {
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearSmoothTimer();
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
    };
  }, [clearSmoothTimer]);

  // Only sync viewport from server prop when switching to a different node/board
  useEffect(() => {
    if (lastSyncedBoardKeyRef.current !== boardKey) {
      lastSyncedBoardKeyRef.current = boardKey;
      clearSmoothTimer();
      setSmoothPan(false);
      setLocalViewport(viewport);
      setNativeZoom(resolveNativeZoom(viewport.zoom));
      setLassoMatch(null);
    }
  }, [boardKey, viewport, clearSmoothTimer, resolveNativeZoom]);

  // Smooth <300ms pan-to-focus triggered strictly once per unique focusRequest.seq
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.seq === lastHandledFocusSeqRef.current) return;
    lastHandledFocusSeqRef.current = focusRequest.seq;

    const target = widgetsRef.current.find((w) => w.id === focusRequest.widgetId);
    const el = containerRef.current;
    if (!target || !el) {
      onFocusHandledRef.current();
      return;
    }
    const rect = el.getBoundingClientRect();
    const zoom =
      typeof focusRequest.targetZoom === "number"
        ? clampZoom(focusRequest.targetZoom)
        : clampZoom(Math.max(0.85, Math.min(1.05, localViewportRef.current.zoom)));
    const effectiveH = target.layout.minimized ? MINIMIZED_WIDGET_HEIGHT : target.layout.h;
    const centerX = target.layout.x + target.layout.w / 2;
    const centerY = target.layout.y + effectiveH / 2;
    const next: BoardViewport = {
      x: Math.round(rect.width / 2 - centerX * zoom),
      y: Math.round(rect.height / 2 - centerY * zoom),
      zoom,
    };

    clearSmoothTimer();
    setSmoothPan(true);
    setLocalViewport(next);
    onViewportCommitRef.current(next);
    smoothTimerRef.current = window.setTimeout(() => {
      smoothTimerRef.current = null;
      setSmoothPan(false);
      setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
      onFocusHandledRef.current();
    }, 260);
  }, [focusRequest, clearSmoothTimer, resolveNativeZoom]);

  const toBoardPoint = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const el = containerRef.current;
      if (!el) return [0, 0];
      const rect = el.getBoundingClientRect();
      const vp = localViewportRef.current;
      const x = (clientX - rect.left - vp.x) / Math.max(vp.zoom, 0.25);
      const y = (clientY - rect.top - vp.y) / Math.max(vp.zoom, 0.25);
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    },
    [],
  );

  const handleFitAll = useCallback(() => {
    const el = containerRef.current;
    const list = widgetsRef.current;
    if (!el || list.length === 0) return;
    const rect = el.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const w of list) {
      const effectiveH = w.layout.minimized ? MINIMIZED_WIDGET_HEIGHT : w.layout.h;
      minX = Math.min(minX, w.layout.x);
      minY = Math.min(minY, w.layout.y);
      maxX = Math.max(maxX, w.layout.x + w.layout.w);
      maxY = Math.max(maxY, w.layout.y + effectiveH);
    }
    const padding = 48;
    const contentW = Math.max(1, maxX - minX + padding * 2);
    const contentH = Math.max(1, maxY - minY + padding * 2);
    const zoom = clampZoom(Math.min(1, rect.width / contentW, rect.height / contentH));
    const next: BoardViewport = {
      x: Math.round((rect.width - (maxX - minX) * zoom) / 2 - minX * zoom),
      y: Math.round((rect.height - (maxY - minY) * zoom) / 2 - minY * zoom),
      zoom,
    };
    clearSmoothTimer();
    setSmoothPan(true);
    setLocalViewport(next);
    onViewportCommitRef.current(next);
    smoothTimerRef.current = window.setTimeout(() => {
      smoothTimerRef.current = null;
      setSmoothPan(false);
      setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
    }, 260);
  }, [clearSmoothTimer, resolveNativeZoom]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1 && event.pointerType === "mouse") return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-board-controls], [data-lasso-bar], [data-ink-controls]")) {
      return;
    }

    // Non-ink widgets always own their own events
    const widgetHost = target.closest("[data-widget-id]") as HTMLElement | null;
    if (widgetHost && widgetHost.dataset.widgetType !== "ink-group") {
      return;
    }

    setLassoMatch(null);

    const isPen = event.pointerType === "pen";
    const isTouch = event.pointerType === "touch";
    const wantsMiddlePan = event.button === 1;

    // Apple Pencil draws directly on background canvas anytime (unless eraser/lasso is selected)
    const effectiveTool: BoardTool = wantsMiddlePan
      ? "select"
      : isPen
        ? activeTool === "eraser" || activeTool === "highlighter" || activeTool === "lasso"
          ? activeTool
          : "pen"
        : isTouch && penOnly
          ? "select"
          : activeTool;

    if (effectiveTool === "select") {
      onClearSelection();
      event.currentTarget.setPointerCapture(event.pointerId);
      clearSmoothTimer();
      setSmoothPan(false);
      setIsPanning(true);
      activePointerRef.current = {
        mode: "pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        vx: localViewportRef.current.x,
        vy: localViewportRef.current.y,
      };
      return;
    }

    onClearSelection();
    event.currentTarget.setPointerCapture(event.pointerId);
    const [bx, by] = toBoardPoint(event.clientX, event.clientY);

    if (effectiveTool === "eraser") {
      activePointerRef.current = {
        mode: "erase",
        pointerId: event.pointerId,
        points: [[bx, by]],
      };
      return;
    }

    if (effectiveTool === "lasso") {
      activePointerRef.current = {
        mode: "lasso",
        pointerId: event.pointerId,
        points: [[bx, by]],
      };
      setLassoPoints([[bx, by]]);
      return;
    }

    const pressure = isPen && event.pressure > 0 ? event.pressure : 0.5;
    const baseSize = STROKE_SIZE_BY_TIER[sizeTier];
    const stroke: SketchStroke = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool: effectiveTool === "highlighter" ? "highlighter" : "pen",
      color: colorToken,
      size: effectiveTool === "highlighter" ? baseSize * 3.5 : baseSize,
      points: [[bx, by, Math.round(pressure * 100) / 100]],
    };
    activePointerRef.current = {
      mode: "draw",
      pointerId: event.pointerId,
      stroke,
    };
    setLiveStroke(stroke);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = activePointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;

    if (active.mode === "pan") {
      setLocalViewport((prev) => ({
        ...prev,
        x: Math.round(active.vx + (event.clientX - active.startX)),
        y: Math.round(active.vy + (event.clientY - active.startY)),
      }));
      return;
    }

    const [bx, by] = toBoardPoint(event.clientX, event.clientY);

    if (active.mode === "draw") {
      const pressure =
        event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5;
      active.stroke = {
        ...active.stroke,
        points: [...active.stroke.points, [bx, by, Math.round(pressure * 100) / 100]],
      };
      setLiveStroke(active.stroke);
      return;
    }

    if (active.mode === "erase") {
      active.points.push([bx, by]);
      return;
    }

    if (active.mode === "lasso") {
      active.points.push([bx, by]);
      setLassoPoints([...active.points]);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = activePointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    activePointerRef.current = null;

    if (active.mode === "pan") {
      setIsPanning(false);
      setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
      onViewportCommitRef.current(localViewportRef.current);
      return;
    }

    if (active.mode === "draw") {
      const finished = active.stroke;
      setLiveStroke(null);
      if (finished.points.length >= 1) {
        onBackgroundStrokeComplete(finished);
      }
      return;
    }

    if (active.mode === "erase") {
      if (active.points.length > 0) {
        onBackgroundErasePath(active.points);
      }
      return;
    }

    if (active.mode === "lasso") {
      const poly = active.points;
      setLassoPoints(null);
      if (poly.length < 4) return;

      const inkGroups = widgetsRef.current.filter(
        (w): w is InkGroupWidget => w.type === "ink-group",
      );
      const matchedByGroup: Record<string, string[]> = {};
      const groupIds: string[] = [];
      let totalStrokes = 0;
      let hasPartialGroup = false;

      for (const grp of inkGroups) {
        const hitIds = grp.data.strokes
          .filter((st) =>
            strokeIntersectsLasso(st, poly, grp.layout.x, grp.layout.y),
          )
          .map((st) => st.id);
        if (hitIds.length > 0) {
          matchedByGroup[grp.id] = hitIds;
          groupIds.push(grp.id);
          totalStrokes += hitIds.length;
          if (hitIds.length < grp.data.strokes.length) {
            hasPartialGroup = true;
          }
        }
      }

      if (totalStrokes === 0) return;

      const sumX = poly.reduce((acc, p) => acc + p[0], 0);
      const sumY = poly.reduce((acc, p) => acc + p[1], 0);
      setLassoMatch({
        polygon: poly,
        centroid: { x: sumX / poly.length, y: sumY / poly.length },
        matchedByGroup,
        groupIds,
        totalStrokes,
        canMerge: groupIds.length >= 2,
        canSplit: hasPartialGroup,
      });
    }
  };

  // Default wheel behavior: zoom canvas smoothly around pointer.
  // Inner scrollable areas inside widgets (e.g. long chat/notes) keep native scroll unless Ctrl/Cmd is held.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const widgetHost = target.closest("[data-widget-id]") as HTMLElement | null;
      const isNonInkWidget =
        Boolean(widgetHost) && widgetHost?.dataset.widgetType !== "ink-group";
      const isWidgetHeader = Boolean(target.closest("[data-widget-header='true']"));
      const isWidgetMinimized = widgetHost?.dataset.widgetMinimized === "true";

      if (
        isNonInkWidget &&
        widgetHost &&
        !isWidgetHeader &&
        !isWidgetMinimized &&
        !event.ctrlKey &&
        !event.metaKey &&
        hasScrollableAncestorWithin(target, widgetHost)
      ) {
        return;
      }

      event.preventDefault();
      clearSmoothTimer();
      setSmoothPan(false);

      const curr = localViewportRef.current;
      const rect = el.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;

      const rawDy =
        event.deltaMode === 1
          ? event.deltaY * 32
          : event.deltaMode === 2
            ? event.deltaY * 400
            : event.deltaY;
      if (rawDy === 0) return;

      const clampedDy = Math.max(-240, Math.min(240, rawDy));
      const sensitivity = event.ctrlKey || event.metaKey ? 0.0055 : 0.0014;
      const factor = Math.exp(-clampedDy * sensitivity);
      const nextZoom = clampZoom(curr.zoom * factor);
      if (nextZoom === curr.zoom) return;

      const scaleChange = nextZoom / curr.zoom;
      const next: BoardViewport = {
        x: Math.round(pointerX - (pointerX - curr.x) * scaleChange),
        y: Math.round(pointerY - (pointerY - curr.y) * scaleChange),
        zoom: nextZoom,
      };
      setLocalViewport(next);

      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
        onViewportCommitRef.current(localViewportRef.current);
      }, 180);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [clearSmoothTimer, resolveNativeZoom]);

  const stepZoom = (delta: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const curr = localViewportRef.current;
    const nextZoom = clampZoom(curr.zoom + delta);
    const scaleChange = nextZoom / curr.zoom;
    const next: BoardViewport = {
      x: Math.round(cx - (cx - curr.x) * scaleChange),
      y: Math.round(cy - (cy - curr.y) * scaleChange),
      zoom: nextZoom,
    };
    clearSmoothTimer();
    setSmoothPan(true);
    setLocalViewport(next);
    onViewportCommitRef.current(next);
    smoothTimerRef.current = window.setTimeout(() => {
      smoothTimerRef.current = null;
      setSmoothPan(false);
      setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
    }, 240);
  };

  const resetZoom = () => {
    const next: BoardViewport = { ...localViewportRef.current, zoom: 1 };
    clearSmoothTimer();
    setSmoothPan(true);
    setLocalViewport(next);
    onViewportCommitRef.current(next);
    smoothTimerRef.current = window.setTimeout(() => {
      smoothTimerRef.current = null;
      setSmoothPan(false);
      setNativeZoom(resolveNativeZoom(localViewportRef.current.zoom));
    }, 240);
  };

  const liveStrokePath = useMemo(() => {
    if (!liveStroke) return null;
    const isHighlighter = liveStroke.tool === "highlighter";
    const outline = getStroke(liveStroke.points, {
      size: liveStroke.size,
      thinning: isHighlighter ? 0.1 : 0.55,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: liveStroke.points.every((p) => p[2] === 0.5 || p[2] === 0),
    });
    return {
      d: getSvgPathFromStroke(outline),
      fill: resolveStrokeColor(liveStroke.color, theme, true),
      opacity: isHighlighter ? 0.32 : 0.96,
    };
  }, [liveStroke, theme]);

  const activeLassoPoly = lassoPoints ?? lassoMatch?.polygon ?? null;
  const lassoPathD = useMemo(() => {
    if (!activeLassoPoly || activeLassoPoly.length < 2) return "";
    return (
      activeLassoPoly
        .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`)
        .join(" ") + (lassoMatch ? " Z" : "")
    );
  }, [activeLassoPoly, lassoMatch]);

  const hasAnyInk = widgets.some((w) => w.type === "ink-group");
  const cursorClass =
    activeTool === "select"
      ? isPanning
        ? "cursor-grabbing"
        : "cursor-grab"
      : "cursor-crosshair";

  const liveScale = localViewport.zoom / Math.max(nativeZoom, 0.25);
  const hasLiveScale = Math.abs(liveScale - 1) >= 0.0005;
  const viewportTransform = hasLiveScale
    ? `translate(${localViewport.x}px, ${localViewport.y}px) scale(${liveScale})`
    : `translate(${localViewport.x}px, ${localViewport.y}px)`;

  return (
    <div
      ref={containerRef}
      data-infinite-board="true"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`relative flex-1 min-h-0 overflow-hidden studio-board-surface select-none touch-none ${cursorClass}`}
    >
      <div
        data-board-viewport="true"
        className={`absolute left-0 top-0 origin-top-left ${
          smoothPan ? "studio-board-pan-smooth" : ""
        }`}
        style={{
          transform: viewportTransform,
        }}
      >
        <div
          data-board-world="true"
          data-native-zoom={nativeZoom}
          className="relative"
          style={{
            zoom: nativeZoom === 1 ? undefined : nativeZoom,
            WebkitTextSizeAdjust: "100%",
            textSizeAdjust: "100%",
          }}
        >
        {children({ zoom: localViewport.zoom, isBoardPanning: isPanning })}

        {/* Live freehand ink & lasso SVG overlay in board coordinates */}
        {liveStrokePath || lassoPathD ? (
          <svg
            width="1"
            height="1"
            className="absolute left-0 top-0 overflow-visible pointer-events-none"
            style={{ zIndex: 9990 }}
          >
            {liveStrokePath ? (
              <path
                d={liveStrokePath.d}
                fill={liveStrokePath.fill}
                fillOpacity={liveStrokePath.opacity}
              />
            ) : null}
            {lassoPathD ? (
              <path
                d={lassoPathD}
                fill="var(--accent-soft)"
                fillOpacity={0.3}
                stroke="var(--accent)"
                strokeWidth={2}
                strokeDasharray="6 4"
              />
            ) : null}
          </svg>
        ) : null}

        {/* Lasso action bar anchored near selection centroid */}
        {lassoMatch ? (
          <div
            data-lasso-bar
            style={{
              position: "absolute",
              left: Math.round(lassoMatch.centroid.x),
              top: Math.round(lassoMatch.centroid.y - 48),
              zIndex: 9995,
            }}
          >
            <Toolbar isAttached aria-label="套索操作" className="px-2">
              <span className="text-xs text-muted px-2">
                已选 {lassoMatch.totalStrokes} 笔
              </span>
              {lassoMatch.canMerge ? (
                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => {
                    onLassoMerge(lassoMatch.groupIds);
                    setLassoMatch(null);
                  }}
                >
                  合并为一组
                </Button>
              ) : null}
              {lassoMatch.canSplit ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    onLassoSplit(lassoMatch.matchedByGroup);
                    setLassoMatch(null);
                  }}
                >
                  拆分为新组件
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onPress={() => setLassoMatch(null)}
              >
                取消
              </Button>
            </Toolbar>
          </div>
        ) : null}
        </div>
      </div>

      {/* Draggable Floating Palette Component */}
      <PaletteWidget
        tool={activeTool}
        colorToken={colorToken}
        sizeTier={sizeTier}
        canUndo={canUndoInk}
        canRedo={canRedoInk}
        hasAnyInk={hasAnyInk}
        onToolChange={onToolChange}
        onColorChange={onColorChange}
        onCycleSize={onCycleSize}
        onUndo={onUndoInk}
        onRedo={onRedoInk}
        onClearAllInk={onClearAllInk}
      />

      {/* Compact Bottom-Right Viewport Dock using HeroUI Toolbar + ButtonGroup */}
      <div data-board-controls className="absolute bottom-4 right-4 z-20">
        <Toolbar isAttached aria-label="画布视图控制">
          {onFocusChat ? (
            <>
              <Tooltip delay={400}>
                <Button
                  isIconOnly
                  variant="ghost"
                  size="sm"
                  aria-label="回到对话"
                  onPress={onFocusChat}
                >
                  <MessageSquare className="size-4" aria-hidden="true" />
                </Button>
                <Tooltip.Content>
                  <p>回到对话</p>
                </Tooltip.Content>
              </Tooltip>
              <Separator orientation="vertical" />
            </>
          ) : null}

          <ButtonGroup size="sm" variant="ghost">
            <Tooltip delay={400}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="缩小画布"
                onPress={() => stepZoom(-0.15)}
              >
                <Minus className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>缩小画布</p>
              </Tooltip.Content>
            </Tooltip>

            <Button
              size="sm"
              variant="ghost"
              aria-label="重置缩放为100%"
              onPress={resetZoom}
              className="font-mono text-xs tabular-nums"
            >
              {Math.round(localViewport.zoom * 100)}%
            </Button>

            <Tooltip delay={400}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="放大画布"
                onPress={() => stepZoom(0.15)}
              >
                <Plus className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>放大画布</p>
              </Tooltip.Content>
            </Tooltip>
          </ButtonGroup>

          <Separator orientation="vertical" />

          <Dropdown>
            <Button isIconOnly variant="ghost" size="sm" aria-label="画布视图操作">
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
            <Dropdown.Popover placement="top end" className="min-w-44">
              <Dropdown.Menu
                onAction={(key) => {
                  const id = String(key);
                  if (id === "fit") handleFitAll();
                  else if (id === "reset") resetZoom();
                  else if (id === "chat") onFocusChat?.();
                  else if (id === "collapsed") onOpenCollapsed?.();
                }}
              >
                <Dropdown.Item id="fit" textValue="适应全部组件">
                  <Label>适应全部组件</Label>
                </Dropdown.Item>
                <Dropdown.Item id="reset" textValue="重置缩放到 100%">
                  <Label>重置缩放到 100%</Label>
                </Dropdown.Item>
                {onFocusChat ? (
                  <Dropdown.Item id="chat" textValue="回到对话">
                    <Label>回到对话</Label>
                  </Dropdown.Item>
                ) : null}
                {collapsedCount > 0 && onOpenCollapsed ? (
                  <Dropdown.Item
                    id="collapsed"
                    textValue={`查看已替换旧卡（${collapsedCount}）`}
                  >
                    <Label>查看已替换旧卡（{collapsedCount}）</Label>
                  </Dropdown.Item>
                ) : null}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </Toolbar>
      </div>
    </div>
  );
}
