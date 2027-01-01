import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Dropdown, Label, Surface, Toolbar } from "@heroui/react";
import { GripHorizontal, Minimize2, MoreHorizontal } from "lucide-react";
import type { Widget, WidgetLayout } from "../../../core/types";
import { useI18n } from "../../lib/i18n";
import type { OverflowMenuItem } from "./WidgetFrame";

interface FramelessWidgetFrameProps {
  widget: Widget;
  zoom: number;
  isSelected: boolean;
  isFullscreen: boolean;
  isHighlighted: boolean;
  isInteractiveSelect: boolean;
  overflowItems?: OverflowMenuItem[];
  onSelect: () => void;
  onToggleFullscreen: () => void;
  onBringToFront: () => void;
  onLayoutCommit: (nextLayout: WidgetLayout) => void;
  onRemove?: () => void;
  children: ReactNode;
}

const MIN_W = 120;
const MIN_H = 100;

export function FramelessWidgetFrame({
  widget,
  zoom,
  isSelected,
  isFullscreen,
  isHighlighted,
  isInteractiveSelect,
  overflowItems,
  onSelect,
  onToggleFullscreen,
  onBringToFront,
  onLayoutCommit,
  onRemove,
  children,
}: FramelessWidgetFrameProps) {
  const { t } = useI18n();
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

  const handlePointerDownMove = (event: React.PointerEvent) => {
    if (!isInteractiveSelect || event.pointerType === "pen") return;
    if (
      (event.target as HTMLElement).closest(
        "button, input, textarea, select, a, [role='button'], [data-slot='dropdown-trigger']",
      )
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
        w: Math.max(MIN_W, Math.round(drag.origin.w + dx)),
        h: Math.max(MIN_H, Math.round(drag.origin.h + dy)),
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
    if (
      finalLayout &&
      (finalLayout.x !== drag.origin.x ||
        finalLayout.y !== drag.origin.y ||
        finalLayout.w !== drag.origin.w ||
        finalLayout.h !== drag.origin.h)
    ) {
      onLayoutCommit(finalLayout);
    }
  };

  const menuItems: OverflowMenuItem[] = [
    { id: "__fullscreen__", label: t("common.fullscreen"), onAction: onToggleFullscreen },
    ...(overflowItems ?? []),
    ...(onRemove && !widget.locked
      ? [{ id: "__remove__", label: t("widget.delete"), variant: "danger" as const, onAction: onRemove }]
      : []),
  ];

  if (isFullscreen && typeof document !== "undefined") {
    return createPortal(
      <div
        className="fixed inset-0 z-50 flex flex-col bg-background p-0 md:p-4"
        data-widget-id={widget.id}
        data-widget-type={widget.type}
        data-widget-fullscreen="true"
      >
        <Surface
          variant="default"
          className="flex flex-col w-full h-full min-h-0 overflow-hidden rounded-none md:rounded-3xl shadow-overlay"
        >
          <div className="h-12 shrink-0 px-4 border-b border-separator flex items-center justify-between gap-2 select-none">
            <span className="text-sm font-medium truncate text-foreground">{widget.title}</span>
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
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
        </Surface>
      </div>,
      document.body,
    );
  }

  return (
    <div
      data-widget-id={widget.id}
      data-widget-type={widget.type}
      data-widget-chrome="frameless"
      onPointerDown={handlePointerDownMove}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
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
      className={`flex flex-col ${
        isSelected ? "rounded-2xl border border-dashed border-accent bg-accent-soft/15" : ""
      } ${isHighlighted ? "studio-widget-highlight rounded-2xl" : ""}`}
    >
      {isSelected ? (
        <div data-ink-controls className="absolute -top-12 right-0 z-20">
          <Toolbar isAttached aria-label={t("widget.framelessActions", { title: widget.title })} className="px-2">
            <span
              className="inline-flex items-center justify-center h-8 w-6 text-muted cursor-grab active:cursor-grabbing"
              aria-hidden="true"
            >
              <GripHorizontal className="size-4" />
            </span>
            <Dropdown>
              <Button isIconOnly size="sm" variant="ghost" aria-label={t("common.moreActions")}>
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-40">
                <Dropdown.Menu
                  onAction={(key) => {
                    menuItems.find((item) => item.id === String(key))?.onAction();
                  }}
                >
                  {menuItems.map((item) => (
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
          </Toolbar>
        </div>
      ) : null}

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>

      {isSelected ? (
        <button
          type="button"
          aria-label={t("widget.resize", { title: widget.title })}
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
