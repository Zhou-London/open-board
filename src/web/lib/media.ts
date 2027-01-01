import { useEffect, useState } from "react";
import { getStroke } from "perfect-freehand";
import type { SketchStroke } from "../../core/types";
import { formatMessage, type ResolvedLocale } from "./i18n";

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    const mq = window.matchMedia(query);
    setMatches(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

export function useIsDesktopBoard(): boolean {
  return useMediaQuery("(min-width: 768px)");
}

export function getSvgPathFromStroke(points: number[][]): string {
  if (!points.length) return "";
  const d = points.reduce<(string | number)[]>(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...points[0], "Q"],
  );
  d.push("Z");
  return d.join(" ");
}

/**
 * Converts any live CSS color token (including oklch / color-mix / var) to #rrggbb
 * so ColorSwatchPicker and Canvas 2D export always match HeroUI's active theme tokens.
 */
function cssColorToHex(cssColor: string, fallbackHex: string): string {
  if (typeof document === "undefined") return fallbackHex;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return fallbackHex;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a === 0) return fallbackHex;
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  } catch {
    return fallbackHex;
  }
}

export function resolveCssTokenHex(varName: string, fallbackHex: string): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallbackHex;
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return fallbackHex;
  return cssColorToHex(raw, fallbackHex);
}

/**
 * Token-aligned ink palette derived directly from HeroUI v3's default theme variables.
 */
const INK_FALLBACKS: Record<
  "light" | "dark",
  Record<"ink" | "primary" | "danger" | "warning" | "surface", string>
> = {
  light: {
    ink: "#18181b",
    primary: "#006fee",
    danger: "#f31260",
    warning: "#f5a524",
    surface: "#ffffff",
  },
  dark: {
    ink: "#fafafa",
    primary: "#338ef7",
    danger: "#f31260",
    warning: "#f5a524",
    surface: "#18181b",
  },
};

export interface InkSwatchOption {
  token: "ink" | "primary" | "danger" | "warning";
  label: string;
  cssVar: string;
  hex: string;
}

export function getInkSwatches(
  theme: "light" | "dark",
  locale: ResolvedLocale = "zh",
): InkSwatchOption[] {
  const fb = INK_FALLBACKS[theme];
  return [
    {
      token: "ink",
      label: formatMessage(locale, "swatch.ink"),
      cssVar: "var(--ink-default)",
      hex: resolveCssTokenHex("--ink-default", fb.ink),
    },
    {
      token: "primary",
      label: formatMessage(locale, "swatch.primary"),
      cssVar: "var(--ink-primary)",
      hex: resolveCssTokenHex("--ink-primary", fb.primary),
    },
    {
      token: "danger",
      label: formatMessage(locale, "swatch.danger"),
      cssVar: "var(--ink-danger)",
      hex: resolveCssTokenHex("--ink-danger", fb.danger),
    },
    {
      token: "warning",
      label: formatMessage(locale, "swatch.warning"),
      cssVar: "var(--ink-warning)",
      hex: resolveCssTokenHex("--ink-warning", fb.warning),
    },
  ];
}

export function resolveStrokeColor(
  tokenOrHex: string,
  theme: "light" | "dark",
  forSvg = false,
): string {
  if (forSvg) {
    if (tokenOrHex === "ink") return "var(--ink-default)";
    if (tokenOrHex === "primary") return "var(--ink-primary)";
    if (tokenOrHex === "danger") return "var(--ink-danger)";
    if (tokenOrHex === "warning") return "var(--ink-warning)";
    return tokenOrHex;
  }
  const fb = INK_FALLBACKS[theme];
  const activeIsTarget =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === theme;
  if (tokenOrHex === "ink") {
    return activeIsTarget ? resolveCssTokenHex("--ink-default", fb.ink) : fb.ink;
  }
  if (tokenOrHex === "primary") {
    return activeIsTarget ? resolveCssTokenHex("--ink-primary", fb.primary) : fb.primary;
  }
  if (tokenOrHex === "danger") {
    return activeIsTarget ? resolveCssTokenHex("--ink-danger", fb.danger) : fb.danger;
  }
  if (tokenOrHex === "warning") {
    return activeIsTarget ? resolveCssTokenHex("--ink-warning", fb.warning) : fb.warning;
  }
  return tokenOrHex;
}

export interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function computeStrokesBounds(strokes: SketchStroke[]): Bounds2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;

  for (const stroke of strokes) {
    const half = Math.max(4, stroke.size / 2);
    for (const [x, y] of stroke.points) {
      found = true;
      if (x - half < minX) minX = x - half;
      if (y - half < minY) minY = y - half;
      if (x + half > maxX) maxX = x + half;
      if (y + half > maxY) maxY = y + half;
    }
  }

  return found ? { minX, minY, maxX, maxY } : null;
}

export function shiftStroke(stroke: SketchStroke, dx: number, dy: number): SketchStroke {
  return {
    ...stroke,
    points: stroke.points.map(([x, y, p]) => [
      Math.round((x + dx) * 10) / 10,
      Math.round((y + dy) * 10) / 10,
      p,
    ]),
  };
}

export function scaleStroke(stroke: SketchStroke, sx: number, sy: number): SketchStroke {
  return {
    ...stroke,
    points: stroke.points.map(([x, y, p]) => [
      Math.round(x * sx * 10) / 10,
      Math.round(y * sy * 10) / 10,
      p,
    ]),
  };
}

export function boundsIntersect(a: Bounds2D, b: Bounds2D, pad = 48): boolean {
  return (
    a.minX <= b.maxX + pad &&
    a.maxX + pad >= b.minX &&
    a.minY <= b.maxY + pad &&
    a.maxY + pad >= b.minY
  );
}

export function pointInPolygon(x: number, y: number, polygon: [number, number][]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function strokeIntersectsLasso(
  stroke: SketchStroke,
  polygon: [number, number][],
  offsetX = 0,
  offsetY = 0,
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) return false;
  let hits = 0;
  for (const [x, y] of stroke.points) {
    if (pointInPolygon(x + offsetX, y + offsetY, polygon)) {
      hits += 1;
      if (hits >= Math.max(1, Math.floor(stroke.points.length * 0.25))) {
        return true;
      }
    }
  }
  return false;
}

export function strokeHitByEraser(
  stroke: SketchStroke,
  eraserPoints: [number, number][],
  offsetX = 0,
  offsetY = 0,
  radius = 16,
): boolean {
  const r2 = radius * radius;
  for (const [sx, sy] of stroke.points) {
    const gx = sx + offsetX;
    const gy = sy + offsetY;
    for (const [ex, ey] of eraserPoints) {
      const dx = gx - ex;
      const dy = gy - ey;
      if (dx * dx + dy * dy <= r2) return true;
    }
  }
  return false;
}

/**
 * Renders a SketchStroke list onto an offscreen canvas using HeroUI surface & ink tokens.
 */
export function renderSketchToPngDataUrl(
  strokes: SketchStroke[],
  options?: {
    width?: number;
    height?: number;
    background?: "paper" | "grid" | "blank";
    theme?: "light" | "dark";
  },
): string {
  const width = Math.max(120, Math.round(options?.width ?? 960));
  const height = Math.max(120, Math.round(options?.height ?? 640));
  const theme = options?.theme ?? "light";
  const background = options?.background ?? "paper";

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const activeIsTarget =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === theme;
  const surfaceBg = activeIsTarget
    ? resolveCssTokenHex("--surface", INK_FALLBACKS[theme].surface)
    : INK_FALLBACKS[theme].surface;

  if (background !== "blank") {
    ctx.fillStyle = surfaceBg;
    ctx.fillRect(0, 0, width, height);
  }

  if (background === "grid") {
    ctx.fillStyle = theme === "dark" ? "rgba(250, 250, 250, 0.14)" : "rgba(24, 24, 27, 0.14)";
    for (let x = 24; x < width; x += 24) {
      for (let y = 24; y < height; y += 24) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    const isEraser = stroke.tool === "eraser";
    const isHighlighter = stroke.tool === "highlighter";

    const outline = getStroke(stroke.points, {
      size: stroke.size,
      thinning: isHighlighter ? 0.1 : 0.55,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: stroke.points.every((p) => p[2] === 0.5 || p[2] === 0),
    });

    const pathData = getSvgPathFromStroke(outline);
    if (!pathData) continue;

    ctx.save();
    if (isEraser) {
      ctx.fillStyle = surfaceBg;
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = resolveStrokeColor(stroke.color, theme, false);
      ctx.globalAlpha = isHighlighter ? 0.32 : 0.96;
    }
    const path2d = new Path2D(pathData);
    ctx.fill(path2d);
    ctx.restore();
  }

  return canvas.toDataURL("image/png");
}

/**
 * Renders an ink-group widget (local stroke coordinates) tightly cropped with clean margin.
 */
export function renderInkGroupToPngDataUrl(
  strokes: SketchStroke[],
  layoutW: number,
  layoutH: number,
  theme: "light" | "dark" = "light",
): string {
  const bounds = computeStrokesBounds(strokes);
  if (!bounds) {
    return renderSketchToPngDataUrl(strokes, {
      width: Math.max(240, layoutW),
      height: Math.max(160, layoutH),
      background: "paper",
      theme,
    });
  }
  const pad = 24;
  const contentW = Math.max(160, Math.ceil(bounds.maxX - bounds.minX + pad * 2));
  const contentH = Math.max(120, Math.ceil(bounds.maxY - bounds.minY + pad * 2));
  const shifted = strokes.map((s) => shiftStroke(s, -bounds.minX + pad, -bounds.minY + pad));
  return renderSketchToPngDataUrl(shifted, {
    width: contentW,
    height: contentH,
    background: "paper",
    theme,
  });
}
