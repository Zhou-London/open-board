import { useEffect, useRef, useState } from "react";
import {
  Button,
  ButtonGroup,
  ColorSwatchPicker,
  Dropdown,
  Label,
  Separator,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  parseColor,
} from "@heroui/react";
import {
  Eraser,
  GripVertical,
  Highlighter,
  Lasso,
  MoreHorizontal,
  MousePointer2,
  Pen,
  Redo2,
  Undo2,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { getInkSwatches, type InkSwatchOption } from "../../lib/media";
import { useTheme } from "../../lib/theme";

export type BoardTool = "select" | "pen" | "highlighter" | "eraser" | "lasso";
export type StrokeWidthTier = "thin" | "medium" | "thick";

export const STROKE_SIZE_BY_TIER: Record<StrokeWidthTier, number> = {
  thin: 3,
  medium: 5,
  thick: 9,
};

interface PaletteWidgetProps {
  tool: BoardTool;
  colorToken: string;
  sizeTier: StrokeWidthTier;
  canUndo: boolean;
  canRedo: boolean;
  hasAnyInk: boolean;
  onToolChange: (tool: BoardTool) => void;
  onColorChange: (token: string) => void;
  onCycleSize: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearAllInk: () => void;
}

export function PaletteWidget({
  tool,
  colorToken,
  sizeTier,
  canUndo,
  canRedo,
  hasAnyInk,
  onToolChange,
  onColorChange,
  onCycleSize,
  onUndo,
  onRedo,
  onClearAllInk,
}: PaletteWidgetProps) {
  const { resolved: theme } = useTheme();
  const { locale, t } = useI18n();
  const [swatches, setSwatches] = useState<InkSwatchOption[]>(() => getInkSwatches(theme, locale));
  const [collapsed, setCollapsed] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    ox: number;
    oy: number;
  } | null>(null);

  useEffect(() => {
    setSwatches(getInkSwatches(theme, locale));
  }, [theme, locale]);

  const handleDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handleDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    setOffset({
      x: Math.round(drag.ox + (event.clientX - drag.startX)),
      y: Math.round(drag.oy + (event.clientY - drag.startY)),
    });
  };

  const handleDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
  };

  const sizeLabel =
    sizeTier === "thin"
      ? t("palette.sizeThin")
      : sizeTier === "thick"
        ? t("palette.sizeThick")
        : t("palette.sizeMedium");
  const dotRadius = sizeTier === "thin" ? 2.5 : sizeTier === "thick" ? 5.5 : 4;
  const activeSwatch = swatches.find((s) => s.token === colorToken) ?? swatches[0];

  if (collapsed) {
    return (
      <div
        data-board-controls
        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
        className="absolute bottom-4 left-4 z-20"
      >
        <Tooltip delay={400}>
          <Button
            isIconOnly
            variant="primary"
            size="lg"
            aria-label={t("palette.expand")}
            onPress={() => setCollapsed(false)}
            className="shadow-overlay"
          >
            <Pen className="size-4" aria-hidden="true" />
          </Button>
          <Tooltip.Content>
            <p>{t("palette.expand")}</p>
          </Tooltip.Content>
        </Tooltip>
      </div>
    );
  }

  return (
    <div
      data-board-controls
      data-palette-widget="true"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      className="absolute bottom-4 left-4 z-20 max-w-[calc(100%-32px)]"
    >
      <Toolbar isAttached aria-label={t("palette.label")} className="px-2">
        <div
          role="presentation"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="h-8 w-4 flex items-center justify-center text-muted cursor-grab active:cursor-grabbing touch-none"
          title={t("palette.dragTooltip")}
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </div>

        <ToggleButtonGroup
          size="sm"
          selectionMode="single"
          disallowEmptySelection
          aria-label={t("palette.toolsLabel")}
          selectedKeys={new Set([tool])}
          onSelectionChange={(keys) => {
            const picked = Array.from(keys)[0];
            if (
              picked === "select" ||
              picked === "pen" ||
              picked === "highlighter" ||
              picked === "eraser" ||
              picked === "lasso"
            ) {
              onToolChange(picked);
            }
          }}
        >
          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="select" aria-label={t("palette.select")}>
              <MousePointer2 className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>{t("palette.select")}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="pen" aria-label={t("palette.pen")}>
              <ToggleButtonGroup.Separator />
              <Pen className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>{t("palette.pen")}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="highlighter" aria-label={t("palette.highlighter")}>
              <ToggleButtonGroup.Separator />
              <Highlighter className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>{t("palette.highlighter")}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="eraser" aria-label={t("palette.eraser")}>
              <ToggleButtonGroup.Separator />
              <Eraser className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>{t("palette.eraser")}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="lasso" aria-label={t("palette.lasso")}>
              <ToggleButtonGroup.Separator />
              <Lasso className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>{t("palette.lasso")}</p>
            </Tooltip.Content>
          </Tooltip>
        </ToggleButtonGroup>

        <Separator orientation="vertical" />

        <ColorSwatchPicker
          key={theme}
          size="sm"
          aria-label={t("palette.inkColor")}
          value={parseColor(activeSwatch.hex)}
          onChange={(color) => {
            const hex = color.toString("hex").toLowerCase();
            const matched = swatches.find((s) => s.hex.toLowerCase() === hex);
            if (matched) {
              onColorChange(matched.token);
              if (tool === "select" || tool === "eraser" || tool === "lasso") {
                onToolChange("pen");
              }
            }
          }}
        >
          {swatches.map((ink) => (
            <ColorSwatchPicker.Item
              key={`${theme}-${ink.token}-${ink.hex}`}
              color={ink.hex}
              aria-label={t("palette.colorAria", { label: ink.label })}
            >
              <ColorSwatchPicker.Swatch />
              <ColorSwatchPicker.Indicator />
            </ColorSwatchPicker.Item>
          ))}
        </ColorSwatchPicker>

        <Separator orientation="vertical" />

        <ButtonGroup size="sm" variant="ghost">
          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={t("palette.sizeTooltip", { size: sizeLabel })}
              onPress={onCycleSize}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r={dotRadius} fill="currentColor" />
              </svg>
            </Button>
            <Tooltip.Content>
              <p>{t("palette.sizeTooltip", { size: sizeLabel })}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={t("palette.undoInk")}
              isDisabled={!canUndo}
              onPress={onUndo}
            >
              <Undo2 className="size-4" aria-hidden="true" />
            </Button>
            <Tooltip.Content>
              <p>{t("palette.undo")}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={t("palette.redoInk")}
              isDisabled={!canRedo}
              onPress={onRedo}
            >
              <Redo2 className="size-4" aria-hidden="true" />
            </Button>
            <Tooltip.Content>
              <p>{t("palette.redo")}</p>
            </Tooltip.Content>
          </Tooltip>
        </ButtonGroup>

        <Dropdown>
          <Button isIconOnly size="sm" variant="ghost" aria-label={t("palette.moreTools")}>
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </Button>
          <Dropdown.Popover placement="top end" className="min-w-40">
            <Dropdown.Menu
              onAction={(key) => {
                const id = String(key);
                if (id === "collapse") setCollapsed(true);
                else if (id === "clear-all") onClearAllInk();
              }}
            >
              <Dropdown.Item id="collapse" textValue={t("palette.collapse")}>
                <Label>{t("palette.collapse")}</Label>
              </Dropdown.Item>
              {hasAnyInk ? (
                <Dropdown.Item
                  id="clear-all"
                  textValue={t("palette.clearAllInk")}
                  variant="danger"
                >
                  <Label>{t("palette.clearAllInk")}</Label>
                </Dropdown.Item>
              ) : null}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </Toolbar>
    </div>
  );
}
