import { expect } from "vitest";
import { SERIES_PAINT } from "../src/charts/basic-core";

interface CellPath {
  readonly tagName: string;
  getAttribute(name: string): string | null;
}

/** Decode the batched paths back into the calendar's original square marks and paint attributes. */
export function decodeCalendarCells(paths: readonly CellPath[]) {
  const cells = [];
  for (const path of paths) {
    expect(path.tagName).toBe("path");
    const d = path.getAttribute("d")!;
    const paint = {
      fill: path.getAttribute("fill"),
      opacity: path.getAttribute("fill-opacity"),
      stroke: path.getAttribute("stroke"),
      strokeOpacity: path.getAttribute("stroke-opacity"),
    };
    let end = 0;
    for (const match of d.matchAll(/M(-?[\d.]+) (-?[\d.]+)h([\d.]+)v([\d.]+)h(-[\d.]+)z/g)) {
      expect(match.index).toBe(end);
      end += match[0].length;
      const [x, y, width, height, back] = match.slice(1).map(Number) as [
        number,
        number,
        number,
        number,
        number,
      ];
      expect(width).toBeGreaterThan(0);
      expect(height).toBe(width);
      expect(back).toBe(-width);
      cells.push({ x, y, width, height, ...paint });
    }
    expect(end).toBeGreaterThan(0);
    expect(end).toBe(d.length);
  }
  return cells.sort((a, b) => a.x - b.x || a.y - b.y);
}

/** Derive the cells from fixture dimensions, calendar days and the opacity rule. */
export function calendarCells(
  width: number,
  height: number,
  lead: number,
  days: number,
  observations: ReadonlyMap<number, number>,
  low: number,
  high: number,
) {
  const weeks = Math.ceil((days + lead) / 7);
  const size = Math.min((width - 40) / weeks, (height - 24) / 7);
  const left = Math.max(32, Math.floor((width - weeks * size + 24) / 2));
  const side = Math.max(0.25, size - Math.min(2, size / 5));
  const inset = (size - side) / 2;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return Array.from({ length: days }, (_, day) => {
    const value = observations.get(day);
    const fraction =
      value === undefined
        ? 0
        : high > low
          ? Math.min(1, Math.max(0, (value - low) / (high - low)))
          : 1;
    return {
      x: round(left + Math.floor((day + lead) / 7) * size + inset),
      y: round(18 + ((day + lead) % 7) * size + inset),
      width: round(side),
      height: round(side),
      fill: value === undefined ? "none" : SERIES_PAINT[0],
      opacity:
        value === undefined ? null : String(Math.round((0.15 + 0.85 * fraction) * 100) / 100),
      stroke: value === undefined ? "currentColor" : null,
      strokeOpacity: value === undefined ? "0.2" : null,
    };
  });
}
