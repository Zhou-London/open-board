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
  const [swatches, setSwatches] = useState<InkSwatchOption[]>(() => getInkSwatches(theme));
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
    setSwatches(getInkSwatches(theme));
  }, [theme]);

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

  const sizeLabel = sizeTier === "thin" ? "细" : sizeTier === "thick" ? "粗" : "中";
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
            aria-label="展开画板工具栏"
            onPress={() => setCollapsed(false)}
            className="shadow-overlay"
          >
            <Pen className="size-4" aria-hidden="true" />
          </Button>
          <Tooltip.Content>
            <p>展开画板工具栏</p>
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
      <Toolbar isAttached aria-label="画板工具栏" className="px-2">
        {/* Drag grip */}
        <div
          role="presentation"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="h-8 w-4 flex items-center justify-center text-muted cursor-grab active:cursor-grabbing touch-none"
          title="拖动画板工具栏"
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </div>

        {/* Drawing tool toggle group */}
        <ToggleButtonGroup
          size="sm"
          selectionMode="single"
          disallowEmptySelection
          aria-label="绘图工具"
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
            <ToggleButton isIconOnly id="select" aria-label="选择与平移">
              <MousePointer2 className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>选择与平移</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="pen" aria-label="画笔">
              <ToggleButtonGroup.Separator />
              <Pen className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>画笔</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="highlighter" aria-label="荧光笔">
              <ToggleButtonGroup.Separator />
              <Highlighter className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>荧光笔</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="eraser" aria-label="橡皮">
              <ToggleButtonGroup.Separator />
              <Eraser className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>橡皮</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <ToggleButton isIconOnly id="lasso" aria-label="套索选择">
              <ToggleButtonGroup.Separator />
              <Lasso className="size-4" aria-hidden="true" />
            </ToggleButton>
            <Tooltip.Content>
              <p>套索选择</p>
            </Tooltip.Content>
          </Tooltip>
        </ToggleButtonGroup>

        <Separator orientation="vertical" />

        {/* Token-driven ColorSwatchPicker */}
        <ColorSwatchPicker
          key={theme}
          size="sm"
          aria-label="墨迹颜色"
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
              aria-label={`颜色：${ink.label}`}
            >
              <ColorSwatchPicker.Swatch />
              <ColorSwatchPicker.Indicator />
            </ColorSwatchPicker.Item>
          ))}
        </ColorSwatchPicker>

        <Separator orientation="vertical" />

        {/* Stroke thickness + Undo / Redo */}
        <ButtonGroup size="sm" variant="ghost">
          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={`笔迹粗细：${sizeLabel}`}
              onPress={onCycleSize}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r={dotRadius} fill="currentColor" />
              </svg>
            </Button>
            <Tooltip.Content>
              <p>笔迹粗细：{sizeLabel}</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="撤销手绘"
              isDisabled={!canUndo}
              onPress={onUndo}
            >
              <Undo2 className="size-4" aria-hidden="true" />
            </Button>
            <Tooltip.Content>
              <p>撤销</p>
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={400}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="重做手绘"
              isDisabled={!canRedo}
              onPress={onRedo}
            >
              <Redo2 className="size-4" aria-hidden="true" />
            </Button>
            <Tooltip.Content>
              <p>重做</p>
            </Tooltip.Content>
          </Tooltip>
        </ButtonGroup>

        {/* Secondary palette actions */}
        <Dropdown>
          <Button isIconOnly size="sm" variant="ghost" aria-label="画板更多工具">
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
              <Dropdown.Item id="collapse" textValue="收起工具栏">
                <Label>收起工具栏</Label>
              </Dropdown.Item>
              {hasAnyInk ? (
                <Dropdown.Item
                  id="clear-all"
                  textValue="清空全部手绘"
                  variant="danger"
                >
                  <Label>清空全部手绘</Label>
                </Dropdown.Item>
              ) : null}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </Toolbar>
    </div>
  );
}
