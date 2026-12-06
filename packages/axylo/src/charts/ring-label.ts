// Ring labels shared by radar and polar bar: kept out of polar-core so donut, pie and the hierarchy charts,
// which share that core, never reach cartesian-core's fitTick.
import { fitTick } from "./cartesian-core.js";
import { put, type Centre } from "./polar-core.js";

/**
 * The dial radius that leaves the longest ring label (fitTick's 7px a character, set margin / 2 beyond the rim)
 * room beside the dial at 3 and 9 o'clock, plus a 4px edge and 1px rounding slack. The claim is capped at 40%
 * of the half-width so the dial stays readable; `margin` is the least room kept on every side.
 */
export function ringRadius(c: Centre, names: readonly string[], margin: number): number {
  let longest = 0;
  // Measured as text: a number by its digits (its own .length is undefined and made the radius NaN). A null
  // name has no .length to read at all; it reserves the four characters of its spelling and is drawn blank.
  for (const name of names) longest = Math.max(longest, ("" + name).length);
  return Math.min(
    c.y - margin,
    c.x - Math.min(Math.max(margin, longest * 7 + margin / 2 + 5), c.x * 0.4),
  );
}
/**
 * A label set off a dial at (x, y), growing away from it: start-anchored right of the centre, end-anchored left
 * of it, centred only on the vertical axis. With `wrap`, a name too long for its room goes on two lines at its
 * last word gap before fitTick cuts letters, centred on the point 14px apart.
 */
export function ringLabel(
  c: Centre,
  x: number,
  y: number,
  name: string,
  width: number,
  wrap?: boolean,
): void {
  const mid = Math.abs(x - c.x) < 1,
    room = (mid ? width : x > c.x ? width - x : x) - 4,
    lines = wrap && name.length * 7 > room ? name.split(/ (?=\S+$)/) : [name];
  let ty = y - 7 * (lines.length + 1);
  for (const line of lines)
    put(
      "text",
      {
        x,
        y: (ty += 14),
        "text-anchor": mid ? "middle" : x > c.x ? "start" : "end",
        "dominant-baseline": "middle",
        class: "axylo-axis-label axylo-text-halo",
      },
      // A missing name (a SQL NULL group is JSON null) is blank, as textContent = null is: not the word "null".
      fitTick(line ?? "", room),
    );
}
