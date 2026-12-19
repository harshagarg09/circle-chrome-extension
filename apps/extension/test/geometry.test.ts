import { describe, expect, it } from "vitest";
import {
  boxFromDrag,
  classifyGesture,
  coverage,
  insideLoop,
  pathLength,
  pointInPolygon,
  unionOf,
  type Point,
} from "../src/overlay/geometry";

const circle = (cx: number, cy: number, r: number, n = 40): Point[] =>
  Array.from({ length: n }, (_, i) => ({
    x: cx + r * Math.cos((i / n) * 2 * Math.PI),
    y: cy + r * Math.sin((i / n) * 2 * Math.PI),
  }));

describe("gestures", () => {
  it("a corner-to-corner drag is a box", () => {
    const drag = Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 20, y: 100 + i * 10 }));
    expect(classifyGesture(drag)).toBe("box");
  });
  it("a loop that comes back near its start is a loop", () => {
    expect(classifyGesture(circle(300, 300, 120))).toBe("loop");
  });
  it("a tiny wiggle is not a loop", () => {
    expect(classifyGesture(circle(300, 300, 10))).toBe("box");
  });
  it("box from drag works in any direction", () => {
    expect(boxFromDrag({ x: 200, y: 50 }, { x: 100, y: 150 })).toEqual({ x: 100, y: 50, width: 100, height: 100 });
  });
  it("measures path length", () => {
    expect(pathLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }])).toBe(11);
  });
});

describe("polygons and rects", () => {
  const loop = circle(200, 200, 100);
  it("point in polygon", () => {
    expect(pointInPolygon({ x: 200, y: 200 }, loop)).toBe(true);
    expect(pointInPolygon({ x: 350, y: 200 }, loop)).toBe(false);
  });
  it("a block mostly inside the loop counts; one poking far out does not", () => {
    expect(insideLoop({ x: 150, y: 170, width: 100, height: 60 }, loop)).toBe(true);
    expect(insideLoop({ x: 180, y: 180, width: 400, height: 40 }, loop)).toBe(false);
  });
  it("coverage", () => {
    expect(coverage({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 0, width: 100, height: 100 })).toBe(0.5);
  });
  it("union", () => {
    expect(unionOf([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 5, width: 5, height: 20 }])).toEqual({
      x: 0,
      y: 0,
      width: 25,
      height: 25,
    });
  });
});

describe("loose loops", () => {
  it("an ellipse drawn around a wide block selects it even if corners poke out", () => {
    const n = 48;
    const loop = Array.from({ length: n }, (_, i) => ({
      x: 400 + 380 * Math.cos((i / n) * 2 * Math.PI),
      y: 300 + 129 * Math.sin((i / n) * 2 * Math.PI),
    }));
    expect(insideLoop({ x: 60, y: 195, width: 680, height: 210 }, loop)).toBe(true);
  });
});
