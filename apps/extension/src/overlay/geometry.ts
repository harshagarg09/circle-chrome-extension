/** Pure geometry for gestures: no DOM, fully unit-tested. */

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function pathLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1]!, points[i]!);
  return total;
}

export function boundsOf(points: readonly Point[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Movement under this many pixels counts as a click, not a drag. */
export const DRAG_THRESHOLD_PX = 6;

/**
 * A box is a mostly straight corner-to-corner drag; a loop wanders and comes back.
 * Ratio of path length to the start-end distance tells them apart.
 */
export function classifyGesture(points: readonly Point[]): "box" | "loop" {
  if (points.length < 3) return "box";
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const b = boundsOf(points);
  if (b.width < 30 || b.height < 30) return "box";
  const straight = Math.max(dist(first, last), 1);
  return pathLength(points) > 2.2 * straight ? "loop" : "box";
}

/** The rectangle spanned by a box drag (start corner to end corner). */
export function boxFromDrag(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

/** Ray casting test. The polygon is closed implicitly. */
export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const crosses = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function area(r: Rect): number {
  return Math.max(0, r.width) * Math.max(0, r.height);
}

export function intersection(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** Share of `inner`'s area that lies inside `outer` (0 to 1). */
export function coverage(inner: Rect, outer: Rect): number {
  const a = area(inner);
  return a === 0 ? 0 : area(intersection(inner, outer)) / a;
}

export function centerOf(r: Rect): Point {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

export function unionOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const pts = rects.flatMap((r) => [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
  ]);
  return boundsOf(pts);
}

/** Share of a rectangle's area inside a loop, estimated on a 6 x 6 grid of sample points. */
export function loopCoverage(r: Rect, loop: readonly Point[], grid = 6): number {
  let inside = 0;
  for (let i = 0; i < grid; i++) {
    for (let j = 0; j < grid; j++) {
      const p = { x: r.x + ((i + 0.5) / grid) * r.width, y: r.y + ((j + 0.5) / grid) * r.height };
      if (pointInPolygon(p, loop)) inside++;
    }
  }
  return inside / (grid * grid);
}

/** Loop membership: the block's centre is inside the loop and most of its area is (people draw loosely). */
export function insideLoop(r: Rect, loop: readonly Point[]): boolean {
  if (!pointInPolygon(centerOf(r), loop)) return false;
  return area(r) < 2500 || loopCoverage(r, loop) >= 0.6;
}
