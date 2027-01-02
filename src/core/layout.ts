import type { Widget } from './types.js';

const GRID_STEP = 8;
const PLACEMENT_MARGIN = 24;

function snap8(value: number): number {
  return Math.round(value / GRID_STEP) * GRID_STEP;
}

function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  margin = PLACEMENT_MARGIN,
): boolean {
  return !(
    a.x + a.w + margin <= b.x ||
    b.x + b.w + margin <= a.x ||
    a.y + a.h + margin <= b.y ||
    b.y + b.h + margin <= a.y
  );
}

export function findNonOverlappingPosition(
  widgets: Widget[],
  w: number,
  h: number,
  anchorWidgetId?: string,
  preferExactAnchor = false,
): { x: number; y: number } {
  const width = Math.max(240, snap8(w));
  const height = Math.max(160, snap8(h));
  const activeBoxes = widgets
    .filter((item) => !item.layout.minimized)
    .map((item) => ({
      id: item.id,
      x: item.layout.x,
      y: item.layout.y,
      w: item.layout.w,
      h: item.layout.h,
    }));

  const fits = (x: number, y: number): boolean => {
    if (x < 24 || y < 24) return false;
    const candidate = { x, y, w: width, h: height };
    return !activeBoxes.some((box) => rectsOverlap(candidate, box));
  };

  if (anchorWidgetId) {
    const anchorWidget = widgets.find((item) => item.id === anchorWidgetId);
    if (anchorWidget) {
      const anchor = anchorWidget.layout;
      const adjacentCandidates: Array<{ x: number; y: number }> = [];
      if (preferExactAnchor) {
        adjacentCandidates.push({ x: snap8(anchor.x), y: snap8(anchor.y) });
      }
      adjacentCandidates.push(
        { x: snap8(anchor.x + anchor.w + PLACEMENT_MARGIN), y: snap8(anchor.y) },
        { x: snap8(anchor.x), y: snap8(anchor.y + anchor.h + PLACEMENT_MARGIN) },
        { x: snap8(anchor.x - width - PLACEMENT_MARGIN), y: snap8(anchor.y) },
        { x: snap8(anchor.x), y: snap8(anchor.y - height - PLACEMENT_MARGIN) },
      );
      for (const pos of adjacentCandidates) {
        if (fits(pos.x, pos.y)) return pos;
      }
    }
  }

  const startX = 448;
  const maxX = Math.max(startX, 1256 - width);
  for (let y = 24; y <= 4096; y += 32) {
    for (let x = startX; x <= maxX; x += 32) {
      const sx = snap8(x);
      const sy = snap8(y);
      if (fits(sx, sy)) return { x: sx, y: sy };
    }
  }

  const maxBottom = activeBoxes.reduce((acc, b) => Math.max(acc, b.y + b.h), 24);
  return { x: startX, y: snap8(maxBottom + PLACEMENT_MARGIN) };
}

export function nextZIndex(widgets: Widget[]): number {
  return widgets.reduce((max, w) => Math.max(max, w.layout.z ?? 0), 0) + 1;
}
