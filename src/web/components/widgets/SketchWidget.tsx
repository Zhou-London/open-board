import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ButtonGroup,
  ColorSwatch,
  ColorSwatchPicker,
  Dropdown,
  Label,
  Popover,
  Separator,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  parseColor,
} from "@heroui/react";
import { getStroke } from "perfect-freehand";
import {
  Eraser,
  Highlighter,
  MoreHorizontal,
  Pen,
  Redo2,
  Undo2,
} from "lucide-react";
import type { SketchStroke, SketchTool, SketchWidgetData } from "../../../core/types";
import { useI18n } from "../../lib/i18n";
import {
  getInkSwatches,
  getSvgPathFromStroke,
  renderSketchToPngDataUrl,
  resolveStrokeColor,
  type InkSwatchOption,
} from "../../lib/media";
import { useTheme } from "../../lib/theme";

const VIEWBOX_W = 960;
const VIEWBOX_H = 640;
const PEN_IDLE_MS = 3000;

interface SketchWidgetProps {
  widgetId: string;
  data: SketchWidgetData;
  observeEnabled?: boolean;
  onChange: (nextData: SketchWidgetData) => void;
  onPenIdle?: (widgetId: string, revision: number, pngBase64: string) => void;
  extraAction?: React.ReactNode;
}

export function SketchWidget({
  widgetId,
  data,
  observeEnabled = false,
  onChange,
  onPenIdle,
  extraAction,
}: SketchWidgetProps) {
  const { resolved: theme } = useTheme();
  const { locale, t } = useI18n();
  const [swatches, setSwatches] = useState<InkSwatchOption[]>(() => getInkSwatches(theme, locale));
  const [tool, setTool] = useState<SketchTool>("pen");
  const [colorToken, setColorToken] = useState<string>("ink");
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false);
  const [penOnlyMode, setPenOnlyMode] = useState<boolean>(false);
  const [activeStroke, setActiveStroke] = useState<SketchStroke | null>(null);
  const [redoStack, setRedoStack] = useState<SketchStroke[]>([]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const lastScheduledRevRef = useRef<number>(data.lastObservedRevision ?? 0);

  const strokes = data.strokes;

  useEffect(() => {
    setSwatches(getInkSwatches(theme, locale));
  }, [theme, locale]);

  useEffect(() => {
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, []);

  const scheduleIdleObserve = useCallback(
    (nextStrokes: SketchStroke[], nextRevision: number) => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      if (!observeEnabled || !onPenIdle) return;
      const baseline = Math.max(data.lastObservedRevision ?? 0, lastScheduledRevRef.current);
      if (nextRevision <= baseline || nextStrokes.length === 0) return;

      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null;
        lastScheduledRevRef.current = nextRevision;
        const png = renderSketchToPngDataUrl(nextStrokes, {
          width: VIEWBOX_W,
          height: VIEWBOX_H,
          background: data.background ?? "paper",
          theme: "light",
        });
        if (png) {
          onPenIdle(widgetId, nextRevision, png);
        }
      }, PEN_IDLE_MS);
    },
    [data.background, data.lastObservedRevision, observeEnabled, onPenIdle, widgetId],
  );

  const toCanvasPoint = (event: React.PointerEvent<SVGSVGElement>): [number, number, number] => {
    const svg = svgRef.current;
    if (!svg) return [0, 0, 0.5];
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * VIEWBOX_W;
    const y = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * VIEWBOX_H;
    const pressure =
      event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5;
    return [
      Math.round(x * 10) / 10,
      Math.round(y * 10) / 10,
      Math.round(pressure * 100) / 100,
    ];
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    event.stopPropagation();
    if (penOnlyMode && event.pointerType !== "pen") {
      return;
    }
    if (event.button !== 0 && event.pointerType === "mouse") return;

    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerIdRef.current = event.pointerId;

    const pt = toCanvasPoint(event);
    const size = tool === "highlighter" ? 18 : tool === "eraser" ? 24 : 5;
    const newStroke: SketchStroke = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tool,
      color: colorToken,
      size,
      points: [pt],
    };
    setActiveStroke(newStroke);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const pt = toCanvasPoint(event);
    setActiveStroke((prev) => {
      if (!prev) return prev;
      return { ...prev, points: [...prev.points, pt] };
    });
  };

  const finishStroke = (event: React.PointerEvent<SVGSVGElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    activePointerIdRef.current = null;

    if (!activeStroke) return;
    const finished = activeStroke;
    setActiveStroke(null);
    setRedoStack([]);

    const nextStrokes = [...strokes, finished];
    const nextRevision = (data.revision ?? 0) + 1;
    onChange({
      ...data,
      strokes: nextStrokes,
      revision: nextRevision,
    });
    scheduleIdleObserve(nextStrokes, nextRevision);
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    const popped = strokes[strokes.length - 1];
    const nextStrokes = strokes.slice(0, -1);
    const nextRevision = (data.revision ?? 0) + 1;
    setRedoStack((prev) => [...prev, popped]);
    onChange({
      ...data,
      strokes: nextStrokes,
      revision: nextRevision,
    });
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    const nextStrokes = [...strokes, restored];
    const nextRevision = (data.revision ?? 0) + 1;
    setRedoStack((prev) => prev.slice(0, -1));
    onChange({
      ...data,
      strokes: nextStrokes,
      revision: nextRevision,
    });
  };

  const handleClear = () => {
    if (strokes.length === 0) return;
    setRedoStack([]);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    onChange({
      ...data,
      strokes: [],
      revision: (data.revision ?? 0) + 1,
    });
  };

  const handleExportPng = () => {
    const png = renderSketchToPngDataUrl(strokes, {
      width: VIEWBOX_W,
      height: VIEWBOX_H,
      background: data.background ?? "paper",
      theme: "light",
    });
    if (!png) return;
    const link = document.createElement("a");
    link.href = png;
    link.download = `sketch-${widgetId}.png`;
    link.click();
  };

  const renderedStrokes = useMemo(() => {
    const all = activeStroke ? [...strokes, activeStroke] : strokes;
    return all.map((st) => {
      const isEraser = st.tool === "eraser";
      const isHighlighter = st.tool === "highlighter";
      const outline = getStroke(st.points, {
        size: st.size,
        thinning: isHighlighter ? 0.1 : 0.55,
        smoothing: 0.5,
        streamline: 0.5,
        simulatePressure: st.points.every((p) => p[2] === 0.5 || p[2] === 0),
      });
      const d = getSvgPathFromStroke(outline);
      const fill = isEraser ? "var(--surface)" : resolveStrokeColor(st.color, theme, true);
      const opacity = isHighlighter ? 0.32 : 0.96;
      return { id: st.id, d, fill, opacity };
    });
  }, [activeStroke, strokes, theme]);

  const activeSwatch = swatches.find((s) => s.token === colorToken) ?? swatches[0];

  const handleSelectColor = (color: ReturnType<typeof parseColor>, closePopover?: boolean) => {
    const hex = color.toString("hex").toLowerCase();
    const matched = swatches.find((s) => s.hex.toLowerCase() === hex);
    if (matched) {
      setColorToken(matched.token);
      if (tool === "eraser") setTool("pen");
    }
    if (closePopover) {
      setColorPopoverOpen(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 px-3 md:px-4 py-2 border-b border-separator bg-surface flex flex-wrap items-center justify-between gap-2">
        <Toolbar aria-label={t("sketch.toolbar")} className="flex items-center gap-1 md:gap-2">
          <ToggleButtonGroup
            size="sm"
            selectionMode="single"
            disallowEmptySelection
            aria-label={t("sketch.brushTools")}
            selectedKeys={new Set([tool])}
            onSelectionChange={(keys) => {
              const picked = Array.from(keys)[0];
              if (picked === "pen" || picked === "highlighter" || picked === "eraser") {
                setTool(picked);
              }
            }}
          >
            <Tooltip delay={400}>
              <ToggleButton isIconOnly id="pen" aria-label={t("sketch.pen")}>
                <Pen className="size-4" aria-hidden="true" />
              </ToggleButton>
              <Tooltip.Content>
                <p>{t("sketch.pen")}</p>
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
          </ToggleButtonGroup>

          <div className="md:hidden">
            <Popover isOpen={colorPopoverOpen} onOpenChange={setColorPopoverOpen}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={t("sketch.strokeColorAria", { label: activeSwatch.label })}
                data-mobile-color-trigger="true"
              >
                <ColorSwatch
                  color={parseColor(activeSwatch.hex)}
                  size="xs"
                  shape="circle"
                  aria-hidden="true"
                />
              </Button>
              <Popover.Content placement="bottom start" offset={6}>
                <Popover.Dialog aria-label={t("sketch.chooseStrokeColor")} className="p-2 flex items-center">
                  <ColorSwatchPicker
                    key={`mobile-${theme}`}
                    size="md"
                    aria-label={t("sketch.strokeColor")}
                    value={parseColor(activeSwatch.hex)}
                    onChange={(color) => handleSelectColor(color, true)}
                  >
                    {swatches.map((ink) => (
                      <ColorSwatchPicker.Item
                        key={`mobile-${theme}-${ink.token}-${ink.hex}`}
                        color={ink.hex}
                        aria-label={t("palette.colorAria", { label: ink.label })}
                      >
                        <ColorSwatchPicker.Swatch />
                        <ColorSwatchPicker.Indicator />
                      </ColorSwatchPicker.Item>
                    ))}
                  </ColorSwatchPicker>
                </Popover.Dialog>
              </Popover.Content>
            </Popover>
          </div>

          <div className="hidden md:flex items-center">
            <ColorSwatchPicker
              key={theme}
              size="sm"
              aria-label={t("sketch.strokeColor")}
              value={parseColor(activeSwatch.hex)}
              onChange={(color) => handleSelectColor(color)}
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
          </div>

          <Separator orientation="vertical" className="hidden md:block h-4" />

          <div className="hidden md:flex items-center">
            <Switch size="sm" isSelected={penOnlyMode} onChange={setPenOnlyMode}>
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Label className="text-xs font-normal text-foreground">{t("sketch.penOnly")}</Label>
              </Switch.Content>
            </Switch>
          </div>
        </Toolbar>

        <div className="flex items-center gap-1 md:gap-2">
          {extraAction}
          <ButtonGroup size="sm" variant="ghost">
            <Tooltip delay={400}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={t("palette.undo")}
                isDisabled={strokes.length === 0}
                onPress={handleUndo}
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
                aria-label={t("palette.redo")}
                isDisabled={redoStack.length === 0}
                onPress={handleRedo}
              >
                <Redo2 className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>{t("palette.redo")}</p>
              </Tooltip.Content>
            </Tooltip>
          </ButtonGroup>

          <Dropdown>
            <Button isIconOnly size="sm" variant="ghost" aria-label={t("sketch.moreActions")}>
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
            <Dropdown.Popover placement="bottom end" className="min-w-40">
              <Dropdown.Menu
                onAction={(key) => {
                  const id = String(key);
                  if (id === "pen-only") setPenOnlyMode((prev) => !prev);
                  else if (id === "export") handleExportPng();
                  else if (id === "clear") handleClear();
                }}
              >
                <Dropdown.Item id="pen-only" textValue={t("sketch.togglePenOnly")}>
                  <Label>
                    {penOnlyMode ? t("sketch.disablePenOnly") : t("sketch.enablePenOnly")}
                  </Label>
                </Dropdown.Item>
                <Dropdown.Item
                  id="export"
                  textValue={t("sketch.exportPng")}
                  isDisabled={strokes.length === 0}
                >
                  <Label>{t("common.exportImage")}</Label>
                </Dropdown.Item>
                <Dropdown.Item
                  id="clear"
                  textValue={t("sketch.clear")}
                  variant="danger"
                  isDisabled={strokes.length === 0}
                >
                  <Label>{t("sketch.clear")}</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      </div>

      <div
        className="flex-1 min-h-0 relative overflow-hidden bg-surface"
        style={{
          backgroundImage:
            data.background === "grid" || data.background === "paper" || !data.background
              ? "radial-gradient(circle, var(--board-dot) 1px, transparent 1px)"
              : undefined,
          backgroundSize: "24px 24px",
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
          preserveAspectRatio="none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="w-full h-full block touch-none cursor-crosshair select-none"
          aria-label={t("sketch.canvasAria")}
        >
          {renderedStrokes.map((st) => (
            <path key={st.id} d={st.d} fill={st.fill} fillOpacity={st.opacity} />
          ))}
        </svg>

        {strokes.length === 0 && !activeStroke ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <span className="text-xs text-muted">
              {penOnlyMode ? t("sketch.placeholderPenOnly") : t("sketch.placeholderDefault")}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
