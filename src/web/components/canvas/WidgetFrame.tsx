import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Chip, Dropdown, Label, Surface, Tooltip } from "@heroui/react";
import { ChevronDown, Minimize2, MoreHorizontal } from "lucide-react";
import type { Widget, WidgetLayout } from "../../../core/types";
import { getWidgetTypeLabel } from "../../lib/labels";

export interface OverflowMenuItem {
  id: string;
  label: string;
  variant?: "default" | "danger";
  onAction: () => void;
}

interface WidgetFrameProps {
  widget: Widget;
  mode: "board" | "mobile";
  zoom: number;
  isHighlighted: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onBringToFront: () => void;
  onLayoutChange: (nextLayout: WidgetLayout) => void;
  onInteractChange: (interacting: boolean) => void;
  onRemove?: () => void;
  overflowItems?: OverflowMenuItem[];
  headerLeft?: ReactNode;
  headerExtra?: ReactNode;
  children: ReactNode;
}

const MIN_WIDTH = 320;
const MIN_HEIGHT = 240;
const MINIMIZED_HEIGHT = 48;
const INTERACTIVE_HEADER_SELECTOR =
  "button, input, textarea, a, [role='button'], [role='switch'], [role='menuitem'], [data-slot='dropdown-trigger'], [data-slot='popover-trigger']";
const INTERACTIVE_BODY_SELECTOR =
  "button, a, input, textarea, select, label, summary, [role='button'], [role='radio'], [role='checkbox'], [role='menuitem'], [role='slider'], [contenteditable='true']";

export function WidgetFrame({
  widget,
  mode,
  zoom,
  isHighlighted,
  isFullscreen,
  onToggleFullscreen,
  onBringToFront,
  onLayoutChange,
  onInteractChange,
  onRemove,
  overflowItems,
  headerLeft,
  headerExtra,
  children,
}: WidgetFrameProps) {
  const [draftLayout, setDraftLayout] = useState<WidgetLayout | null>(null);
  const dragStateRef = useRef<{
    kind: "drag" | "resize";
    startX: number;
    startY: number;
    origin: WidgetLayout;
  } | null>(null);

  const activeLayout = draftLayout ?? widget.layout;
  const isMinimized = mode === "board" && !isFullscreen && Boolean(activeLayout.minimized);
  const widgetTitle = widget.title || getWidgetTypeLabel(widget.type);

  const handleToggleMinimize = () => {
    onBringToFront();
    onLayoutChange({
      ...widget.layout,
      minimized: !widget.layout.minimized,
    });
  };

  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(INTERACTIVE_HEADER_SELECTOR)) {
      return;
    }
    event.stopPropagation();
    window.getSelection()?.removeAllRanges();
    onToggleFullscreen();
  };

  const handleBodyDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (mode !== "board" || isFullscreen) return;
    if ((event.target as HTMLElement).closest(INTERACTIVE_BODY_SELECTOR)) {
      return;
    }
    event.stopPropagation();
    window.getSelection()?.removeAllRanges();
    onToggleFullscreen();
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onToggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, onToggleFullscreen]);

  const handleDragPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== "board" || isFullscreen) return;
    if ((event.target as HTMLElement).closest(INTERACTIVE_HEADER_SELECTOR)) {
      return;
    }
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onBringToFront();
    onInteractChange(true);
    dragStateRef.current = {
      kind: "drag",
      startX: event.clientX,
      startY: event.clientY,
      origin: widget.layout,
    };
    setDraftLayout(widget.layout);
  };

  const handleResizePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (mode !== "board" || isFullscreen) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onBringToFront();
    onInteractChange(true);
    dragStateRef.current = {
      kind: "resize",
      startX: event.clientX,
      startY: event.clientY,
      origin: widget.layout,
    };
    setDraftLayout(widget.layout);
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const drag = dragStateRef.current;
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
        w: Math.max(MIN_WIDTH, Math.round(drag.origin.w + dx)),
        h: Math.max(MIN_HEIGHT, Math.round(drag.origin.h + dy)),
      });
    }
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    event.stopPropagation();
    const finalLayout = draftLayout;
    dragStateRef.current = null;
    setDraftLayout(null);
    onInteractChange(false);
    if (
      finalLayout &&
      (finalLayout.x !== drag.origin.x ||
        finalLayout.y !== drag.origin.y ||
        finalLayout.w !== drag.origin.w ||
        finalLayout.h !== drag.origin.h)
    ) {
      onLayoutChange(finalLayout);
    }
  };

  const isAnnotation =
    (widget.type === "card" || widget.type === "knowledge-card") &&
    (widget.data as { variant?: string }).variant === "annotation";
  const isUnderstood =
    ((widget.type === "card" || widget.type === "knowledge-card") &&
      (widget.data as { variant?: string }).variant !== "annotation" &&
      (widget.data as { masteryStatus?: string }).masteryStatus === "understood") ||
    (widget.type === "interactive-web" &&
      widget.data.masteryStatus === "understood");

  const surfaceElevationClass = isAnnotation
    ? "bg-danger-soft ring-1 ring-danger/25 shadow-surface"
    : isUnderstood
      ? "ring-1 ring-success/40 shadow-surface"
      : mode === "board" || isFullscreen
        ? "shadow-surface"
        : "";

  const combinedMenuItems: OverflowMenuItem[] = [
    ...(!isFullscreen
      ? [
          {
            id: "__fullscreen__",
            label: "全屏显示",
            variant: "default" as const,
            onAction: onToggleFullscreen,
          },
        ]
      : []),
    ...(overflowItems ?? []),
    ...(onRemove && !widget.locked
      ? [
          {
            id: "__remove__",
            label: "移除组件",
            variant: "danger" as const,
            onAction: onRemove,
          },
        ]
      : []),
  ];

  const isDragging =
    draftLayout !== null &&
    (draftLayout.x !== widget.layout.x || draftLayout.y !== widget.layout.y);

  const wrapperStyle: React.CSSProperties | undefined = isFullscreen
    ? undefined
    : mode === "board"
      ? {
          position: "absolute",
          left: widget.layout.x,
          top: widget.layout.y,
          width: activeLayout.w,
          height: isMinimized ? MINIMIZED_HEIGHT : activeLayout.h,
          zIndex: activeLayout.z,
          transform: isDragging
            ? `translate(${draftLayout.x - widget.layout.x}px, ${draftLayout.y - widget.layout.y}px)`
            : undefined,
        }
      : undefined;

  const wrapperClass = isFullscreen
    ? "fixed inset-0 z-50 flex flex-col bg-background p-0 md:p-4"
    : mode === "board"
      ? undefined
      : "w-full h-full flex flex-col min-h-0";

  const frameContent = (
    <div
      style={wrapperStyle}
      className={wrapperClass}
      data-widget-id={widget.id}
      data-widget-type={widget.type}
      data-widget-minimized={isMinimized ? "true" : "false"}
      data-widget-fullscreen={isFullscreen ? "true" : "false"}
      onPointerDown={mode === "board" && !isFullscreen ? onBringToFront : undefined}
    >
      <Surface
        variant="default"
        className={`flex flex-col w-full h-full min-h-0 overflow-hidden ${
          isFullscreen
            ? "rounded-none md:rounded-3xl"
            : mode === "board"
              ? "rounded-3xl"
              : "rounded-none"
        } ${surfaceElevationClass} ${isHighlighted ? "studio-widget-highlight" : ""}`}
      >
        <div
          data-widget-header="true"
          onPointerDown={handleDragPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleHeaderDoubleClick}
          className={`h-12 shrink-0 ${
            headerLeft && !isFullscreen ? "pl-2 pr-4" : "px-4"
          } flex items-center justify-between gap-2 select-none ${
            isMinimized ? "" : "border-b border-separator"
          } ${
            mode === "board" && !isFullscreen ? "cursor-grab active:cursor-grabbing" : ""
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {mode === "board" && !isFullscreen ? (
              <Tooltip delay={400}>
                <Button
                  isIconOnly
                  variant="ghost"
                  size="sm"
                  aria-label={isMinimized ? `展开${widgetTitle}` : `折叠${widgetTitle}`}
                  aria-expanded={!isMinimized}
                  onPress={handleToggleMinimize}
                >
                  <ChevronDown
                    className={`size-4 studio-motion ${
                      isMinimized ? "-rotate-90" : "rotate-0"
                    }`}
                    aria-hidden="true"
                  />
                </Button>
                <Tooltip.Content>
                  <p>{isMinimized ? "展开组件" : "折叠组件"}</p>
                </Tooltip.Content>
              </Tooltip>
            ) : null}
            {headerLeft && !isFullscreen ? (
              headerLeft
            ) : (
              <span className="text-sm font-medium truncate text-foreground">
                {widgetTitle}
              </span>
            )}
            {isAnnotation ? (
              <Chip size="sm" color="danger" variant="soft" className="shrink-0">
                <Chip.Label>批注</Chip.Label>
              </Chip>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerExtra}

            {combinedMenuItems.length > 0 ? (
              <Dropdown>
                <Button
                  isIconOnly
                  variant="ghost"
                  size="sm"
                  aria-label={`${widget.title || getWidgetTypeLabel(widget.type)}更多操作`}
                >
                  <MoreHorizontal className="size-4" aria-hidden="true" />
                </Button>
                <Dropdown.Popover placement="bottom end" className="min-w-40">
                  <Dropdown.Menu
                    onAction={(key) => {
                      const found = combinedMenuItems.find((i) => i.id === String(key));
                      found?.onAction();
                    }}
                  >
                    {combinedMenuItems.map((item) => (
                      <Dropdown.Item
                        key={item.id}
                        id={item.id}
                        textValue={item.label}
                        variant={item.variant === "danger" ? "danger" : "default"}
                      >
                        <Label>{item.label}</Label>
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>
            ) : null}

            {isFullscreen ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label="退出全屏"
                onPress={onToggleFullscreen}
              >
                <Minimize2 className="size-4" aria-hidden="true" />
                <span>退出全屏</span>
              </Button>
            ) : null}
          </div>
        </div>

        <div
          onDoubleClick={mode === "board" && !isFullscreen ? handleBodyDoubleClick : undefined}
          className={
            isMinimized
              ? "hidden"
              : "flex-1 min-h-0 flex flex-col overflow-hidden relative"
          }
        >
          {children}
        </div>

        {mode === "board" && !isFullscreen && !isMinimized ? (
          <button
            type="button"
            aria-label={`调整${widget.title}尺寸`}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute bottom-0 right-0 h-8 w-8 cursor-nwse-resize flex items-end justify-end p-2 text-muted hover:text-foreground touch-none"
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
      </Surface>
    </div>
  );

  if (isFullscreen && typeof document !== "undefined") {
    return createPortal(frameContent, document.body);
  }

  return frameContent;
}
