import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Dropdown, Label, Surface, Toolbar } from "@heroui/react";
import { getStroke } from "perfect-freehand";
import { GripHorizontal, Minimize2, MoreHorizontal } from "lucide-react";
import type { InkGroupWidget, SketchWidgetData, WidgetLayout } from "../../../core/types";
import { SketchWidget } from "../widgets/SketchWidget";
import {
  getSvgPathFromStroke,
  renderInkGroupToPngDataUrl,
  resolveStrokeColor,
  scaleStroke,
} from "../../lib/media";
import { useI18n } from "../../lib/i18n";
import { useTheme } from "../../lib/theme";

interface InkGroupFrameProps {
  widget: InkGroupWidget;
  zoom: number;
  isSelected: boolean;
  isFullscreen: boolean;
  isHighlighted: boolean;
  isInteractiveSelect: boolean;
  onSelect: () => void;
  onToggleFullscreen: () => void;
  onBringToFront: () => void;
  onLayoutCommit: (
    nextLayout: WidgetLayout,
    scaledStrokes?: InkGroupWidget["data"]["strokes"],
  ) => void;
  onUpdateData: (nextData: InkGroupWidget["data"]) => void;
  onSplit: () => void;
  onRemove: () => void;
}

const MIN_INK_W = 80;
const MIN_INK_H = 80;

export function InkGroupFrame({
  widget,
  zoom,
  isSelected,
  isFullscreen,
  isHighlighted,
  isInteractiveSelect,
  onSelect,
  onToggleFullscreen,
  onBringToFront,
  onLayoutCommit,
  onUpdateData,
  onSplit,
  onRemove,
}: InkGroupFrameProps) {
  const { resolved: theme } = useTheme();
  const { t } = useI18n();
  const inkTitle = widget.title || t("ink.defaultTitle");
  const [draftLayout, setDraftLayout] = useState<WidgetLayout | null>(null);
  const dragRef = useRef<{
    kind: "drag" | "resize";
    startX: number;
    startY: number;
    origin: WidgetLayout;
  } | null>(null);

  const activeLayout = draftLayout ?? widget.layout;
  const isDragging =
    draftLayout !== null &&
    (draftLayout.x !== widget.layout.x || draftLayout.y !== widget.layout.y);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onToggleFullscreen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, onToggleFullscreen]);

  const renderedPaths = useMemo(() => {
    return widget.data.strokes.map((st) => {
      const isHighlighter = st.tool === "highlighter";
      const outline = getStroke(st.points, {
        size: st.size,
        thinning: isHighlighter ? 0.1 : 0.55,
        smoothing: 0.5,
        streamline: 0.5,
        simulatePressure: st.points.every((p) => p[2] === 0.5 || p[2] === 0),
      });
      return {
        id: st.id,
        d: getSvgPathFromStroke(outline),
        fill: resolveStrokeColor(st.color, theme, true),
        opacity: isHighlighter ? 0.32 : 0.96,
      };
    });
  }, [widget.data.strokes, theme]);

  const handleExportPng = () => {
    const png = renderInkGroupToPngDataUrl(
      widget.data.strokes,
      widget.layout.w,
      widget.layout.h,
      "light",
    );
    if (!png) return;
    const link = document.createElement("a");
    link.href = png;
    link.download = `${widget.id}.png`;
    link.click();
  };

  const handlePointerDownMove = (event: React.PointerEvent) => {
    if (!isInteractiveSelect) return;
    if (event.pointerType === "pen") return;
    if (
      (event.target as HTMLElement).closest("button, [data-slot='dropdown-trigger']")
    ) {
      return;
    }
    event.stopPropagation();
    onSelect();
    onBringToFront();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind: "drag",
      startX: event.clientX,
      startY: event.clientY,
      origin: widget.layout,
    };
    setDraftLayout(widget.layout);
  };

  const handleResizePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onBringToFront();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind: "resize",
      startX: event.clientX,
      startY: event.clientY,
      origin: widget.layout,
    };
    setDraftLayout(widget.layout);
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.stopPropagation();
    const dx = (event.clientX - drag.startX) / Math.max(zoom, 0.25);
    const dy = (event.clientY - drag.startY) / Math.max(zoom, 0.25);
    if (drag.kind === "drag") {
      setDraftLayout({
        ...drag.origin,
        x: Math.round(drag.origin.x + dx),
        y: Math.round(drag.origin.y + dy),
      });
    } else {
      setDraftLayout({
        ...drag.origin,
        w: Math.max(MIN_INK_W, Math.round(drag.origin.w + dx)),
        h: Math.max(MIN_INK_H, Math.round(drag.origin.h + dy)),
      });
    }
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.stopPropagation();
    const finalLayout = draftLayout;
    dragRef.current = null;
    setDraftLayout(null);
    if (!finalLayout) return;

    if (
      drag.kind === "resize" &&
      (finalLayout.w !== drag.origin.w || finalLayout.h !== drag.origin.h)
    ) {
      const sx = finalLayout.w / Math.max(1, drag.origin.w);
      const sy = finalLayout.h / Math.max(1, drag.origin.h);
      const scaled = widget.data.strokes.map((st) => scaleStroke(st, sx, sy));
      onLayoutCommit(finalLayout, scaled);
    } else if (finalLayout.x !== drag.origin.x || finalLayout.y !== drag.origin.y) {
      onLayoutCommit(finalLayout);
    }
  };

  if (isFullscreen && typeof document !== "undefined") {
    const scaleX = 960 / Math.max(1, widget.layout.w);
    const scaleY = 640 / Math.max(1, widget.layout.h);
    const sketchData: SketchWidgetData = {
      strokes: widget.data.strokes.map((s) => scaleStroke(s, scaleX, scaleY)),
      revision: widget.data.revision,
      background: "paper",
      lastObservedRevision: widget.data.lastObservedRevision,
    };

    return createPortal(
      <div
        className="fixed inset-0 z-50 flex flex-col bg-background p-0 md:p-4"
        data-widget-id={widget.id}
        data-widget-type="ink-group"
      >
        <Surface
          variant="default"
          className="flex flex-col w-full h-full min-h-0 overflow-hidden rounded-none md:rounded-3xl shadow-overlay"
        >
          <div
            onDoubleClick={(event) => {
              if ((event.target as HTMLElement).closest("button")) return;
              event.stopPropagation();
              onToggleFullscreen();
            }}
            className="h-12 shrink-0 px-4 border-b border-separator flex items-center justify-between gap-2 select-none"
          >
            <span className="text-sm font-medium truncate text-foreground">
              {inkTitle}
            </span>
            <Button
              variant="secondary"
              size="sm"
              aria-label={t("common.exitFullscreen")}
              onPress={onToggleFullscreen}
            >
              <Minimize2 className="size-4" aria-hidden="true" />
              <span>{t("common.exitFullscreen")}</span>
            </Button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <SketchWidget
              widgetId={widget.id}
              data={sketchData}
              onChange={(nextSketch) => {
                const invX = widget.layout.w / 960;
                const invY = widget.layout.h / 640;
                onUpdateData({
                  ...widget.data,
                  strokes: nextSketch.strokes.map((s) => scaleStroke(s, invX, invY)),
                  revision: nextSketch.revision,
                });
              }}
            />
          </div>
        </Surface>
      </div>,
      document.body,
    );
  }

  return (
    <div
      data-widget-id={widget.id}
      data-widget-type="ink-group"
      data-ink-selected={isSelected ? "true" : "false"}
      onPointerDown={handlePointerDownMove}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={(event) => {
        if (!isInteractiveSelect) return;
        if (
          (event.target as HTMLElement).closest(
            "button, [data-ink-controls], [data-slot='dropdown-trigger']",
          )
        ) {
          return;
        }
        event.stopPropagation();
        onToggleFullscreen();
      }}
      style={{
        position: "absolute",
        left: widget.layout.x,
        top: widget.layout.y,
        width: activeLayout.w,
        height: activeLayout.h,
        zIndex: activeLayout.z,
        transform: isDragging
          ? `translate(${draftLayout.x - widget.layout.x}px, ${draftLayout.y - widget.layout.y}px)`
          : undefined,
        pointerEvents: isInteractiveSelect ? "auto" : "none",
      }}
      className={`select-none ${
        isInteractiveSelect ? "cursor-pointer" : ""
      } ${
        isSelected
          ? "rounded-2xl border border-dashed border-accent bg-accent-soft/25"
          : ""
      } ${isHighlighted ? "studio-widget-highlight rounded-2xl" : ""}`}
    >
      {isSelected ? (
        <div data-ink-controls className="absolute -top-12 right-0 z-20">
          <Toolbar isAttached aria-label={t("ink.actions")} className="px-2">
            <span
              className="inline-flex items-center justify-center h-8 w-6 text-muted cursor-grab active:cursor-grabbing"
              aria-hidden="true"
            >
              <GripHorizontal className="size-4" />
            </span>

            <Dropdown>
              <Button isIconOnly size="sm" variant="ghost" aria-label={t("ink.moreActions")}>
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-36">
                <Dropdown.Menu
                  onAction={(key) => {
                    const id = String(key);
                    if (id === "fullscreen") onToggleFullscreen();
                    else if (id === "split") onSplit();
                    else if (id === "export") handleExportPng();
                    else if (id === "delete") onRemove();
                  }}
                >
                  <Dropdown.Item id="fullscreen" textValue={t("common.fullscreenEdit")}>
                    <Label>{t("common.fullscreenEdit")}</Label>
                  </Dropdown.Item>
                  {widget.data.strokes.length > 1 ? (
                    <Dropdown.Item id="split" textValue={t("ink.split")}>
                      <Label>{t("ink.split")}</Label>
                    </Dropdown.Item>
                  ) : null}
                  <Dropdown.Item id="export" textValue={t("common.exportImage")}>
                    <Label>{t("common.exportImage")}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="delete" textValue={t("common.delete")} variant="danger">
                    <Label>{t("common.delete")}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </Toolbar>
        </div>
      ) : null}

      <svg
        viewBox={`0 0 ${Math.max(1, widget.layout.w)} ${Math.max(1, widget.layout.h)}`}
        preserveAspectRatio="none"
        className="w-full h-full block overflow-visible pointer-events-none"
        aria-label={inkTitle}
      >
        {renderedPaths.map((st) => (
          <path key={st.id} d={st.d} fill={st.fill} fillOpacity={st.opacity} />
        ))}
      </svg>

      {isSelected ? (
        <button
          type="button"
          aria-label={t("widget.resize", { title: inkTitle })}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="absolute bottom-0 right-0 h-8 w-8 cursor-nwse-resize flex items-end justify-end p-2 text-accent touch-none"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path
              d="M9 1L1 9M9 5L5 9"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

interface InkGroupMobileViewProps {
  widget: InkGroupWidget;
  onUpdateData: (nextData: InkGroupWidget["data"]) => void;
}

export function InkGroupMobileView({ widget, onUpdateData }: InkGroupMobileViewProps) {
  const scaleX = 960 / Math.max(1, widget.layout.w);
  const scaleY = 640 / Math.max(1, widget.layout.h);
  const sketchData: SketchWidgetData = {
    strokes: widget.data.strokes.map((s) => scaleStroke(s, scaleX, scaleY)),
    revision: widget.data.revision,
    background: "paper",
    lastObservedRevision: widget.data.lastObservedRevision,
  };

  return (
    <SketchWidget
      widgetId={widget.id}
      data={sketchData}
      onChange={(nextSketch) => {
        const invX = widget.layout.w / 960;
        const invY = widget.layout.h / 640;
        onUpdateData({
          ...widget.data,
          strokes: nextSketch.strokes.map((s) => scaleStroke(s, invX, invY)),
          revision: nextSketch.revision,
        });
      }}
    />
  );
}
