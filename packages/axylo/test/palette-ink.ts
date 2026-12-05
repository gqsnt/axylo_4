/**
 * The label ink a default palette slot must take when CSS cannot resolve `contrast-color()`, derived from the
 * palette (decision 0003) and the ink rule alone: white where it reaches WCAG 4.5:1 on the color the scheme
 * paints, else the dark label ink, else black. Independent of the driver's own table.
 */
import { DARK, LIGHT } from "../src/theme/palette";

const lum = (hex: string): number =>
  [1, 3, 5].reduce((sum, at, k) => {
    const v = parseInt(hex.slice(at, at + 2), 16) / 255;
    return (
      sum + [0.2126, 0.7152, 0.0722][k]! * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    );
  }, 0);
export const wcagRatio = (a: string, b: string): number => {
  const x = lum(a),
    y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const inkOnHex = (hex: string): string =>
  wcagRatio("#ffffff", hex) >= 4.5
    ? "#ffffff"
    : wcagRatio("#111827", hex) >= 4.5
      ? "#111827"
      : "#000000";

/** `slot` counts from zero. Always `light-dark(light,dark)`, so the ink follows the chart's used scheme. */
export function paletteInk(slot: number): string {
  return `light-dark(${inkOnHex(LIGHT.series[slot % 8]!)},${inkOnHex(DARK.series[slot % 8]!)})`;
}

/** The ink's [light, dark] hexes. */
export function schemeInks(fill: string): [string, string] {
  const m = /^light-dark\((#[0-9a-f]{6}),(#[0-9a-f]{6})\)$/i.exec(fill);
  return m ? [m[1]!, m[2]!] : [fill, fill];
}

/** Lowest contrast of `fill` on what slot `slot` paints, over both schemes. */
export function slotInkRatio(fill: string, slot: number): number {
  const [light, dark] = schemeInks(fill);
  return Math.min(
    wcagRatio(light, LIGHT.series[slot % 8]!),
    wcagRatio(dark, DARK.series[slot % 8]!),
  );
}
