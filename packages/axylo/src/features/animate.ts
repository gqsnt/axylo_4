// axylo/features/animate: opt-in entry and update motion through the Web Animations API. Effects live outside
// the DOM (no style attribute, no <style>, no markup), so strict CSP, Trusted Types and export stay clean, and
// a cancelled or finished animation always leaves the mark exactly as the driver painted it.
import type { AnyFeature, ShellEvent } from "../shell/contracts.js";
import type { PolarState, PolarOptions } from "../charts/donut.js";
import type { GaugeState } from "../charts/gauge.js";
import { mountOf } from "../shell/runtime.js";

export interface AnimateOptions {
  /** Milliseconds per mark (default 420); zero or less turns the feature off. */
  readonly duration?: number;
  /** Any CSS easing (default `cubic-bezier(0.16, 1, 0.3, 1)`). */
  readonly easing?: string;
  /** Milliseconds before the first mark starts (default 0). */
  readonly delay?: number;
  /** Per-mark offset: true = 16 ms, a number = that many ms, false or 0 = all at once. Capped at 180 ms total. */
  readonly stagger?: boolean | number;
}

const bars =
  "bar bin stem target range connector wick candle-up candle-down candle-hollow volume-up volume-down";
const others =
  " line area area-line slice arc point cell tile node edge ribbon band needle track zone";
const scale = (n: number, axis = "") => `scale${axis}(${n})`;
const grow = (from: string, origin = "center", to = scale(1), box = "fill-box"): Keyframe[] =>
  [from, to].map((transform, i) => ({
    transform,
    opacity: i ? 1 : 0,
    transformBox: box,
    transformOrigin: origin,
  }));
// SSR stubs and old engines have no Element.animate: their marks simply stay as painted.
const motionable = (m?: Element): m is Element => typeof m?.animate == "function";
const fade = () => [{ opacity: 0 }, { opacity: 1 }];
// No overshoot: a mark that briefly reads past its value misstates the data.
const pop = () => grow(scale(0));
const axisGrow = (horizontal: boolean, origin = horizontal ? "left center" : "center bottom") => {
  const axis = horizontal ? "X" : "Y";
  return grow(scale(0, axis), origin, scale(1, axis));
};
// Uncovers a line or area left to right: every x stays where the data puts it, unlike a scaleX squeeze.
const reveal = () => [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }];
const NUM = /-?[\d.]+(?:e[-+]?\d+)?/g;
const numbers = (path: string | null) => (path?.match(NUM) ?? []).map(Number);
const stroke = (length: number) =>
  [length, 0].map((offset) => ({
    strokeDasharray: String(length),
    strokeDashoffset: String(offset),
  }));

const select = (names: string) => ".axylo-" + names.split(" ").join(",.axylo-");
// Paints a path template ("#" per number) with one row of numbers.
const fillPath = (template: string, row: Box) => {
  let j = 0;
  return `path("${template.replace(/#/g, () => String(row[j++]))}")`;
};
// One compound path contains all the dumbbell connectors. Interpolate each L from its own M,
// including descending spans. A bounded set of frames keeps the path data linear in row count.
function connectors(path: string, stagger: boolean): Keyframe[] {
  const segments = path.match(/M[^M]+/g)!;
  const groups = stagger ? Math.min(segments.length, 8) : 1;
  return Array.from({ length: groups + 1 }, (_, frame) => {
    const d = segments
      .map((segment, i) =>
        i * groups < frame * segments.length ? segment : segment.replace(/M(.*)L.*/, "M$1L$1"),
      )
      .join("");
    return { d: `path("${d}")` };
  });
}

/**
 * The part of a chart host the entrance reads. Structural, like the tooltip's host, because
 * `ShellHost<unknown, unknown>` would reject every typed chart: its `chart.update` takes the chart's own options.
 */
// Reading exact colors, prices, quartiles or a point cloud while marks move misleads, so these paint instantly.
// A regex literal, not a split string: module scope must stay free of calls so a bare import drops to nothing.
const still = /^(?:heatmap|calendar|horizon|parallel|candlestick|scatter|boxplot|violin|ridgeline)$/;

// A bar subpath as [lo, hi, base, end, radius]: category span, value-axis pixels and corner radius.
type Box = number[];
// Reads both shapes the bar drivers paint (square boxPath and the rounded-cap path) into one form,
// so old and new geometry always interpolate command for command.
function boxes(d: string, horizontal: boolean, zero: number): Box[] | null {
  const out: Box[] = [];
  for (const part of d.split(/(?=M)/)) {
    const n = numbers(part);
    if (n.length === 5) {
      const [x, y, w, h] = n as [number, number, number, number];
      const lo = horizontal ? y : x,
        p = horizontal ? x : y,
        q = p + (horizontal ? w : h);
      const near = Math.abs(p - zero) < Math.abs(q - zero);
      out.push([lo, lo + (horizontal ? h : w), near ? p : q, near ? q : p, 0]);
    } else if (n.length === 13)
      out.push(
        horizontal
          ? [n[1]!, n[9]!, n[0]!, n[3]!, n[6]! - n[1]!]
          : [n[0]!, n[8]!, n[1]!, n[4]!, n[5]! - n[0]!],
      );
    else return null;
  }
  return out;
}
const flat = ([lo, hi]: Box, zero: number): Box => [lo!, hi!, zero, zero, 0];
// Where no zero rule is painted (the cartesian composite), the baseline is the value-axis edge every box touches;
// a lone or all-equal set keeps the positive side, the one case the path cannot tell apart.
const edgeOf = (d: string, horizontal: boolean) => {
  // A NaN zero leaves each box as [lo, hi, far, near]: bottom then top, or right then left.
  const list = boxes(d, horizontal, NaN) ?? [];
  return (horizontal ? [3, 2] : [2, 3])
    .map((j) => list[0]?.[j])
    .find((c) => list.every((b) => b.slice(2, 4).some((v) => Math.abs(v - c!) < 1)));
};
const pathOf = (list: Box[], horizontal: boolean): string =>
  `path("${list
    .map(([lo, hi, a, b, r]) => {
      const i = b! + (b! < a! ? r! : -r!);
      return horizontal
        ? `M${a},${lo}H${i}Q${b},${lo} ${b},${lo! + r!}V${hi! - r!}Q${b},${hi} ${i},${hi}H${a}Z`
        : `M${lo},${a}V${i}Q${lo},${b} ${lo! + r!},${b}H${hi! - r!}Q${hi},${b} ${hi},${i}V${a}Z`;
    })
    .join("")}")`;
// Previous geometry of one bar path: where its last motion started and ended, and the motion itself.
interface Snapshot {
  keys: string[];
  from: Box[];
  to: Box[];
  motion?: Animation;
  // Geometry at eased progress p when the motion is not a straight from → to tween (the entrance sweep).
  at?: (p: number) => Box[];
}
// Where a mark is on screen now: the eased progress of its running motion, or its painted end.
function current(snap: Snapshot): Box[] {
  const p = snap.motion?.effect?.getComputedTiming?.().progress ?? 1;
  if (snap.at) return snap.at(p);
  return snap.to.map((to, k) => to.map((v, j) => snap.from[k]![j]! + (v - snap.from[k]![j]!) * p));
}
// Category identity per subpath, in paint order, so an update follows each bar to its new slot.
function keysOf(state: unknown, series: number, count: number): string[] {
  const s = state as {
    categories?: readonly string[];
    x?: ArrayLike<number>;
    order?: ArrayLike<number>;
    bands?: { end: ArrayLike<number> }[];
  } | null;
  const keys: string[] = [];
  const end = s?.bands?.[series]?.end;
  if (end && s.x)
    for (let rank = 0; rank < s.x.length; rank++) {
      const i = s.order ? s.order[rank]! : rank;
      if (Number.isFinite(end[i])) keys.push(String(s.categories?.[i] ?? s.x[i]));
    }
  else for (let k = 0; k < count; k++) keys.push(String(k));
  return keys.map((k, i) => (keys.indexOf(k) < i ? k + "#" + i : k));
}

type Ring = { x: number; y: number; inner: number; outer: number };
// 2π as a literal: a Math.PI read at module scope is a property access bundlers keep without annotations.
const TURN = 6.283185307179586;
// Same convention as the polar drivers (12 o'clock, clockwise), inlined so this feature pulls in no polar chunk.
const polarXY = (g: Ring, r: number, a: number) =>
  `${g.x + Math.sin(a) * r},${g.y - Math.cos(a) * r}`;
// A ring sector as two half-span arcs, so every frame has the same commands and no large-arc flag to flip mid-tween.
const sector = (g: Ring, from: number, to: number): string => {
  const mid = (from + to) / 2;
  const arc = (r: number, a: number, s: number) => `A${r},${r} 0 0 ${s} ${polarXY(g, r, a)}`;
  return `M${polarXY(g, g.outer, from)}${arc(g.outer, mid, 1)}${arc(g.outer, to, 1)}L${polarXY(g, g.inner, to)}${arc(g.inner, mid, 0)}${arc(g.inner, from, 0)}Z`;
};
// Dense enough that the chord between two frames stays within a fraction of a pixel of the arc.
const SAMPLES = 48;
// Frames of one slice: at eased progress p every slice shows [from, min(to, edge(p))], so one clock hand divides the whole.
function sweepFrames(g: Ring, from: number, to: number): Keyframe[] {
  const frames: Keyframe[] = [{ d: `path("${sector(g, from, from)}")`, offset: 0 }];
  const a = from / TURN,
    b = to / TURN;
  for (let k = 0; k <= SAMPLES; k++) {
    const p = a + ((b - a) * k) / SAMPLES;
    frames.push({ d: `path("${sector(g, from, p * TURN)}")`, offset: p });
  }
  frames.push({ d: `path("${sector(g, from, to)}")`, offset: 1 });
  return frames;
}
// Slice spans in paint order with their keys: the slice label, or Other's label.
function spans(state: unknown): { keys: string[]; list: Box[]; index: number[] } {
  const s = state as PolarState<PolarOptions>;
  const keys: string[] = [],
    list: Box[] = [],
    index: number[] = [];
  for (let rank = 0; rank < s.shown.length; rank++) {
    const i = s.shown[rank]!;
    keys.push(s.slices[i]?.label ?? s.other!.label);
    list.push([s.ends[rank - 1] ?? 0, s.ends[rank]!]);
    index.push(i);
  }
  return { keys, list, index };
}

export interface AnimateHost {
  readonly chart: {
    readonly on?: (event: ShellEvent, listener: (detail: unknown) => void) => () => void;
  };
  options(): unknown;
  readonly svg?: SVGSVGElement;
}

export function animate(options: AnimateOptions = {}): AnyFeature<AnimateHost> {
  return {
    id: "animate",
    setup(host) {
      const duration = options.duration ?? 420;
      const easing = options.easing ?? "cubic-bezier(0.16, 1, 0.3, 1)";
      const delay = Math.max(0, options.delay ?? 0);
      const stagger = options.stagger ?? 16;
      const step = Math.max(0, stagger === true ? 16 : +stagger);
      const timing = { duration, easing, delay, fill: "backwards" } as const;
      let played = false;
      let shown: unknown;
      const running: Animation[] = [];
      const play = (
        mark: SVGElement,
        frames: Keyframe[],
        options: KeyframeAnimationOptions = timing,
      ) => {
        const motion = mark.animate(frames, options);
        running.push(motion);
        return motion;
      };
      const snapshots = new Map<string, Snapshot>();

      const remember = (key: string, keys: string[], to: Box[], from = to): Snapshot => {
        const snap = { keys, from, to };
        snapshots.set(key, snap);
        return snap;
      };

      const stop = (): void => {
        for (const a of running) a.cancel();
        running.length = 0;
      };
      const media = (svg: SVGSVGElement, q: string) =>
        svg.ownerDocument.defaultView?.matchMedia?.(q).matches;

      const offRender = host.chart.on?.("render", () => {
        const inner = mountOf(host.chart);
        const svg = host.svg ?? inner?.svg;
        const kind = inner?.kind ?? "";
        const next = host.options();
        // Only new options are a data update; a resize or theme repaint settles instantly.
        const changed = next !== shown;
        // A new first x is a slid window (live append): its points repaint in place rather than sliding sideways.
        const first = (o: unknown) =>
          (o as { data?: { x?: ArrayLike<unknown> } } | null)?.data?.x?.[0];
        const slid = first(next) !== first(shown);
        shown = next;
        // Translated stream chunks cannot seed a canonical path tween.
        if (kind === "line" && svg?.children[4]?.children[0]?.localName === "g") {
          stop();
          snapshots.clear();
          played = true;
          return;
        }
        const quiet =
          !svg ||
          duration <= 0 ||
          still.test(kind) ||
          media(svg, "(prefers-reduced-motion: reduce)") ||
          media(svg, "(forced-colors: active)");
        const orientation = (next as { orientation?: string } | null)?.orientation;
        const horizontal0 = orientation === "horizontal";
        const bespoke = kind === "bar" || kind === "histogram";
        const zeroPath = bespoke && svg?.querySelectorAll(".axylo-zero")[0]?.getAttribute("d");
        const zero = zeroPath ? +zeroPath.slice(1).split(/[,hv]/)[horizontal0 ? 0 : 1]! : NaN;
        const barPaths = Number.isFinite(zero)
          ? svg!.querySelectorAll<SVGGeometryElement>(".axylo-bar,.axylo-bin")
          : [];
        // Line and area paths keep their own snapshot: one row of path numbers, keyed by the command template.
        const traced =
          (kind === "line" || kind === "area") && svg
            ? Array.from(
                svg.querySelectorAll<SVGGeometryElement>(
                  ".axylo-line,.axylo-area,.axylo-area-line",
                ),
              )
            : [];
        const update = played;
        // The first paint is the entrance even when it stayed still, so leaving reduced motion or forced colors
        // never replays it on a later resize.
        played = true;
        // Freeze where every bar is on screen before any running motion is cancelled.
        const now = new Map<string, Snapshot>();
        for (const [key, snap] of snapshots)
          now.set(key, { ...snap, to: current(snap), motion: undefined });
        stop();
        snapshots.clear();
        for (const m of barPaths) {
          const role = m.getAttribute("class")!.split(" ")[0]!;
          const key = role + (m.getAttribute("data-series") ?? "");
          const list = boxes(m.getAttribute("d") ?? "", horizontal0, zero);
          if (!list) continue;
          const keys = keysOf(
            role === "axylo-bar" ? inner?.state() : null,
            +(m.getAttribute("data-series") ?? 0),
            list.length,
          );
          if (keys.length !== list.length) continue;
          const snap = remember(
            key,
            keys,
            list,
            list.map((b) => flat(b, zero)),
          );
          const old = now.get(key);
          if (
            !update ||
            quiet ||
            !changed ||
            barPaths.length > 200 ||
            !motionable(m)
          )
            continue;
          const before = new Map(old?.keys.map((k, i) => [k, old.to[i]!]));
          snap.from = list.map((b, i) => before.get(keys[i]!) ?? flat(b, zero));
          // A removed bar shrinks back to zero inside the same path; the painted d already omits it.
          const gone = old
            ? old.keys.filter((k) => !keys.includes(k)).map((k) => before.get(k)!)
            : [];
          snap.motion = play(m, [
            { d: pathOf(snap.from.concat(gone), horizontal0) },
            { d: pathOf(list.concat(gone.map((b) => flat(b, zero))), horizontal0) },
          ] as Keyframe[]);
        }
        for (const m of traced) {
          const d = m.getAttribute("d") ?? "";
          const nums = numbers(d);
          const keys = [d.replace(NUM, "#")];
          const key = m.getAttribute("class")! + (m.getAttribute("data-series") ?? "");
          const snap = remember(key, keys, [nums]);
          const old = now.get(key);
          // Same command template means the same point count. Dense paths repaint instantly.
          if (
            !update ||
            quiet ||
            !changed ||
            !old ||
            old.keys[0] !== keys[0] ||
            slid ||
            nums.length > 4000 ||
            m.hasAttribute("data-axylo-dense") ||
            !motionable(m)
          )
            continue;
          const at = old.to[0]!;
          snap.from = [at];
          snap.motion = play(m, [
            { d: fillPath(keys[0]!, at) },
            { d: `path("${d}")` },
          ] as Keyframe[]);
        }
        // Slices keep their angles keyed by label; geometry is read live, so a resize never replays them.
        const slices = (kind === "donut" || kind === "pie") && svg;
        const g = slices && (inner?.state() as PolarState<PolarOptions>).geometry;
        const arcs = new Map<number, SVGGeometryElement>();
        if (g)
          for (const m of svg.querySelectorAll<SVGGeometryElement>(".axylo-slice"))
            arcs.set(+m.getAttribute("data-index")!, m);
        if (g) {
          const { keys, list, index } = spans(inner!.state());
          const snap = remember("slices", keys, list);
          const old = now.get("slices");
          if (update && !quiet && changed && old && list.length <= 200) {
            const before = new Map(old.keys.map((k, i) => [k, old.to[i]!]));
            // A new slice opens from the boundary its predecessor ends on, so neighbours never overlap.
            let edge = 0;
            snap.from = list.map((_, i) => {
              const was = before.get(keys[i]!) ?? [edge, edge];
              edge = was[1]!;
              return was;
            });
            let motion: Animation | undefined;
            list.forEach(([from, to], i) => {
              const m = arcs.get(index[i]!);
              if (!motionable(m)) return;
              const [a, b] = snap.from[i]!;
              const frames = Array.from({ length: SAMPLES + 1 }, (_, k) => {
                const p = k / SAMPLES;
                return {
                  d: `path("${sector(g, a! + (from! - a!) * p, b! + (to! - b!) * p)}")`,
                  offset: p,
                };
              });
              motion = play(m, frames);
            });
            snap.motion = motion;
          }
        }
        // Waterfall: each step grows out of the running total it continues (a drop falls from its top edge),
        // totals rise from zero, and each connector extends while the next step grows.
        const wf =
          kind === "waterfall" &&
          svg &&
          (inner!.state() as {
            labels: readonly string[];
            kinds: readonly (string | undefined)[];
            total: Float64Array;
          } | null);
        const live = !quiet && (!update || changed);
        // Moves a painted rect from box f to its own box b = [x0, y0, x1, y1]; a linear transform keeps every
        // intermediate frame a straight interpolation of the two boxes, so an interruption can read it back.
        const morph = (m: SVGGeometryElement, f: Box, b: Box, wait: number): Animation => {
          const [f0, f1, f2, f3] = f as [number, number, number, number];
          const [x, y, x1, y1] = b as [number, number, number, number];
          // An unchanged span keeps scale exactly 1: float noise would read as a hair of overshoot.
          const ratio = (a: number, c: number) => (Math.abs(a - c) > 1e-9 && c ? a / c : 1);
          const sx = ratio(f2 - f0, x1 - x),
            sy = ratio(f3 - f1, y1 - y);
          return play(
            m,
            [`translate(${f0 - sx * x}px,${f1 - sy * y}px) scale(${sx},${sy})`, "none"].map(
              (transform) => ({
                transform,
                transformBox: "view-box",
                transformOrigin: "0px 0px",
              }),
            ),
            { ...timing, delay: delay + wait },
          );
        };
        // A mark's geometry under a template: path numbers, or the box of a circle, polygon or rect.
        const shape = (m: Element): [string, Box, string | null] => {
          const d = m.getAttribute("d");
          const at = (k: string) => +m.getAttribute(k)!;
          const points = numbers(m.getAttribute("points"));
          return [
            d ? d.replace(NUM, "#") : m.localName,
            d
              ? numbers(d)
              : m.localName === "circle"
                ? [-1, -1, 1, 1].map((k, j) => at(j % 2 ? "cy" : "cx") + k * at("r"))
                : points.length
                  ? [0, 1, 0, 1].map((j, k) =>
                      Math[k < 2 ? "min" : "max"](...points.filter((_, i) => i % 2 === j)),
                    )
                  : [at("x"), at("y"), at("x") + at("width"), at("y") + at("height")],
            d,
          ];
        };
        // Keys one mark's geometry and, on an update, moves it from where its key is on screen now.
        const keyed = (m: SVGGeometryElement, key: string, on: boolean): Snapshot => {
          const [template, box, d] = shape(m);
          const snap = remember(key, [template], [box]);
          const was = now.get(key);
          const from = update && on && was?.keys[0] === template && was.to[0];
          if (from && motionable(m)) {
            snap.from = [from];
            if (d) {
              snap.motion = play(m, [{ d: fillPath(template, from) }, { d: `path("${d}")` }]);
            } else snap.motion = morph(m, from, box, 0);
          }
          return snap;
        };
        if (wf) {
          const rects = svg.querySelectorAll<SVGGeometryElement>("rect.axylo-bar");
          const n = wf.labels.length;
          // Sequential, yet bounded: the whole story ends within duration + 720 ms.
          const gap = step ? Math.min(duration / 2, 720 / n) : 0;
          for (const m of rects) {
            const i = +m.getAttribute("data-index")!;
            const [, box] = shape(m);
            const [x, y, right, bottom] = box as [number, number, number, number];
            const up = wf.total[i]! >= (wf.kinds[i] ? 0 : (wf.total[i - 1] ?? 0));
            const base = horizontal0 ? (up ? x : right) : up ? bottom : y;
            const label = wf.labels[i]!;
            const key = "wf" + (wf.labels.indexOf(label) < i ? label + "#" + i : label);
            const flatBox = horizontal0 ? [base, y, base, bottom] : [x, base, right, base];
            const snap = remember(key, [key], [box], [flatBox]);
            const old = now.get(key);
            if (!live || rects.length > 200 || !motionable(m)) continue;
            if (update) snap.from = [old ? old.to[0]! : flatBox];
            snap.motion = morph(m, snap.from[0]!, box, update ? 0 : i * gap);
          }
          // One connector per adjacent pair. A longer template can never seed a tween below the cap.
          const link = n <= 201 && svg.querySelectorAll<SVGGeometryElement>(".axylo-connector")[0];
          if (link) {
            const d = link.getAttribute("d") ?? "";
            const nums = numbers(d);
            const segments = nums.length / 3;
            // A collapsed segment ends where it starts: its last number takes the start's value-axis coordinate.
            const at = (p: number) =>
              nums.map((v, j) => {
                if (j % 3 < 2) return v;
                const c = nums[j - (horizontal0 ? 1 : 2)]!;
                const k = (j - 2) / 3;
                return c + (v - c) * (gap ? Math.max(0, Math.min(1, p * segments - k)) : p);
              });
            const template = d.replace(NUM, "#");
            const snap = remember("wf-link", [template], [nums], [at(0)]);
            snap.at = (p) => [at(p)];
            const old = now.get("wf-link");
            if (live && segments <= 200 && motionable(link)) {
              const path = (row: number[]) => ({ d: fillPath(template, row) });
              if (!update) {
                // Connector k extends from when step k finishes to when step k + 1 finishes.
                const count = gap ? segments : 1;
                snap.motion = play(
                  link,
                  Array.from({ length: count + 1 }, (_, k) => path(at(k / count))),
                  {
                    duration: gap ? segments * gap : duration / 2,
                    easing: "linear",
                    delay: delay + duration,
                    fill: "backwards",
                  },
                );
              } else if (old && old.keys[0] === template) {
                snap.from = [old.to[0]!];
                snap.at = undefined;
                snap.motion = play(link, [path(old.to[0]!), path(nums)]);
              }
            }
          }
        }
        // Gauge: the value arc and the needle share one angle, one duration and one easing, so they never part;
        // an update travels from the reading on screen, never from the minimum.
        const gs = kind === "gauge" && svg && (inner!.state() as GaugeState | null);
        if (gs && gs.geometry) {
          const c = gs.geometry;
          const angle = ((gs.shown - gs.min) / (gs.max - gs.min)) * (gs.end - gs.start);
          const old = now.get("gauge");
          const snap = remember("gauge", ["gauge"], [[angle]]);
          const a0 = old ? old.to[0]![0]! : 0;
          if (live && a0 !== angle) {
            snap.from = [[a0]];
            const ring = { ...c, inner: 0, outer: 0 };
            const r = c.radius - c.thickness / 2;
            // Two half-span arcs keep the command list fixed and the large-arc flag off at every frame.
            const arcD = (t: number) => {
              const a = gs.start + t;
              const mid = (gs.start + a) / 2;
              return `path("M${polarXY(ring, r, gs.start)}A${r},${r} 0 0 1 ${polarXY(ring, r, mid)}A${r},${r} 0 0 1 ${polarXY(ring, r, a)}")`;
            };
            const arc = svg.querySelectorAll<SVGGeometryElement>(".axylo-arc")[0];
            if (motionable(arc))
              play(
                arc,
                Array.from({ length: SAMPLES + 1 }, (_, k) => ({
                  d: arcD(a0 + ((angle - a0) * k) / SAMPLES),
                })),
              );
            const needle = svg.querySelectorAll<SVGGeometryElement>(".axylo-needle")[0];
            if (motionable(needle)) {
              snap.motion = play(
                needle,
                [`rotate(${a0 - angle}rad)`, "rotate(0rad)"].map((transform) => ({
                  transform,
                  transformBox: "view-box",
                  transformOrigin: `${c.x}px ${c.y}px`,
                })),
              );
            }
          }
        }
        // Sankey: columns appear left to right and each ribbon is uncovered from its source column towards its
        // target as that column appears, so the eye follows volume through the system. An update morphs every
        // node box and ribbon outline, keyed by node ids, from where it is on screen to its new geometry.
        const sk =
          kind === "sankey" &&
          svg &&
          (inner!.state() as {
            ids: readonly string[];
            source: Int32Array;
            target: Int32Array;
            column: Int32Array;
            columns: number;
          } | null);
        if (sk) {
          const nodes = svg.querySelectorAll<SVGGeometryElement>("rect.axylo-node");
          const ribbons = svg.querySelectorAll<SVGGeometryElement>(".axylo-ribbon");
          const n = sk.ids.length;
          const on = live && nodes.length + ribbons.length <= 200;
          // The whole column cascade starts within 180 ms, however many columns there are.
          const gap = step ? Math.min(duration / 2, 180 / Math.max(1, sk.columns - 1)) : 0;
          const seen = new Set<string>();
          for (const m of [...nodes, ...ribbons]) {
            const i = +m.getAttribute("data-index")!;
            const link = i >= n;
            const v = link ? sk.source[i - n]! : i;
            let key = "sk" + sk.ids[v] + (link ? ">" + sk.ids[sk.target[i - n]!] : "");
            // Parallel links between the same pair keep their own identity by occurrence.
            while (seen.has(key)) key += "#";
            seen.add(key);
            const snap = keyed(m, key, on);
            if (on && !snap.motion && motionable(m)) {
              // A node only fades: its height is its value, so it never grows through values it does not have.
              snap.motion = play(m, link ? reveal() : fade(), {
                ...timing,
                delay: delay + (update ? 0 : sk.column[v]! * gap),
              });
            }
          }
        }
        // Tier 2: every mark keeps one box (circle, rect, polygon) or one row of path numbers under a stable key,
        // and an update moves it from where it is on screen. Bubbles are keyed by series name and row label, so
        // each entity travels to its new (x, y, size) like Gapminder; hierarchy marks by node id.
        const owned = new Map<Element, Snapshot>();
        if (svg && /^(bubble|lollipop|funnel|bullet|treemap|sunburst|tree)$/.test(kind)) {
          const st = inner!.state() as {
            series?: { name?: string; labels?: readonly string[] }[];
            seriesAt?: ArrayLike<number> | null;
            rowAt?: ArrayLike<number> | null;
            order?: ArrayLike<number> | null;
            model?: { ids: readonly string[] };
          } | null;
          const list = svg.querySelectorAll<SVGGeometryElement>(
            select("point stem slice bar tile arc node edge"),
          );
          const seen = new Set<string>();
          for (const m of list) {
            const id = m.getAttribute("data-index");
            const cls = m.getAttribute("class")!;
            // A batched path cannot keep individual identities.
            if (id === null && (kind === "bubble" || (st?.model && !cls.includes("axylo-edge"))))
              continue;
            let key = cls + m.getAttribute("data-series") + id;
            if (id && st?.model) key = cls + st.model.ids[+id];
            else if (id && kind === "bubble") {
              const rank = st!.order?.[+id] ?? +id;
              const one = st!.series![st!.seriesAt?.[rank] ?? 0]!;
              const row = st!.rowAt?.[rank] ?? rank;
              key = JSON.stringify([one.name, one.labels?.[row] ?? row]);
            }
            while (seen.has(key)) key += "#";
            seen.add(key);
            const snap = keyed(m, key, live && list.length <= 200);
            const [x0, y0, x1, y1] = snap.to[0]!;
            // A funnel stage enters from its centre line.
            if (!update && kind === "funnel")
              snap.from = [[(x0! + x1!) / 2, y0!, (x0! + x1!) / 2, y1!]];
            owned.set(m, snap);
          }
        }
        if (update || quiet) return;
        // Waterfall, gauge and sankey own their whole entrance above; the track, zones and ticks appear at once.
        // Bubbles and hierarchies have no entrance (motion policy): they paint at once and only move on update.
        if (wf || sk || /^(gauge|bubble|treemap|sunburst|tree)$/.test(kind)) return;

        const names = bars + others + (slices ? " slice-label" : "");
        const marks = Array.from(svg.querySelectorAll<SVGGeometryElement>(select(names)));
        if (marks.length > 200) return;
        const state = inner?.state();
        const horizontal =
          horizontal0 || (orientation !== "vertical" && (kind === "bullet" || kind === "dumbbell"));
        // A side legend shifts the donut/pie pivot. Other polar layouts center the plot in the viewBox.
        const pivot = slices && (state as PolarState<PolarOptions>).geometry;
        const radial = (from: string, to?: string) =>
          grow(from, pivot ? `${pivot.x}px ${pivot.y}px` : "center", to, "view-box");
        const sweep = (degrees: number, size: number) =>
          radial(`rotate(${degrees}deg) ${scale(size)}`, "rotate(0deg) scale(1)");
        const lines = marks.filter((m) => /\baxylo-(area-)?line\b/.test(m.getAttribute("class")!));
        const draw = lines.length <= 12 && lines.every((m) => m.getTotalLength);
        const chord = kind === "chord";

        const counts: Record<string, number> = {};

        // Preserve distinct starts across a dense specialized chart within the 180ms envelope.
        const beat = Math.min(step, 180 / (marks.length + 5));
        for (const m of marks) {
          if (!motionable(m)) continue;
          const cls = m.getAttribute("class")!;
          const role = cls.split(" ")[0]!.slice(6);
          const id = m.getAttribute("data-index");
          const index = +(id ?? 0);
          const count = counts[role] ?? 0;
          counts[role] = count + 1;
          // Slope lines are read as one before/after comparison, so they draw together (motion policy).
          let order = kind === "slope" ? 0 : count;
          let spacing = beat;

          // A dash-offset draw swaps the pattern for one dash, so a dashed line would read solid until it lands;
          // it takes the clip reveal below instead, which leaves the stroke alone.
          const length =
            draw && lines.includes(m) && !m.getAttribute("stroke-dasharray") && m.getTotalLength();
          let frames: Keyframe[];
          if (g && role === "slice") {
            // One clock hand from 12 o'clock: every slice shares duration, easing and delay, and its keyframe
            // offsets are its own angles, so the boundary between neighbours is never drawn twice.
            const rank = spans(state).index.indexOf(index);
            const [from, to] = spans(state).list[rank] ?? [0, 0];
            frames = sweepFrames(g, from!, to!);
            order = 0;
          } else if (g && role === "slice-label") {
            frames = fade();
            order = 0;
            // Labels fade in only after the sweep has closed the ring.
            spacing = 0;
          } else if (length) frames = stroke(length);
          else if (chord || slices) {
            const second = role === "ribbon" || role === "slice-label";
            if (second) {
              frames = role === "ribbon" ? radial(scale(0.85)) : fade();
              order += (chord ? (state as { n: number }).n : (counts.slice ?? 0)) + 5;
            } else frames = sweep(-36, 0.88);
            if (step) frames.splice(1, 0, { ...frames[second ? 0 : 1], offset: 0.55 });
          } else if (kind === "polarBar") frames = radial(scale(0.9));
          else if (kind === "radar") {
            frames = radial(scale(0.9));
            order = counts.area! - 1;
          } else if (kind === "funnel") {
            // A stage widens from the centre line in reading order, never past its value.
            if (id === null) continue;
            frames = grow(scale(0, "X"));
            order = index;
          } else if (kind === "bullet") {
            // Ranges and the target are the reference frame: they are simply there, and only the measure grows.
            if (role !== "bar") continue;
            frames = axisGrow(horizontal);
          } else if (kind === "dumbbell" || kind === "lollipop") {
            if (role === "point" && kind === "lollipop") {
              // The head fades in with its stem: no overshoot, so it never reads past its value.
              frames = fade();
              order = 0;
            } else if (role === "point") {
              frames = pop();
              order = index + (m.getAttribute("stroke") ? 6 : 0);
            } else if (kind === "dumbbell") {
              frames = connectors(m.getAttribute("d")!, step > 0);
            } else {
              // Every subpath starts at the same projected zero, even for mixed-sign series.
              const parts = m
                .getAttribute("d")!
                .slice(1)
                .split("M")
                .map((s) => s.split(/[,HV]/).map(Number));
              const base = parts[0]![horizontal ? 0 : 1]!;
              const offset = base - Math.min(base, ...parts.map((p) => p[2]!));
              frames = axisGrow(
                horizontal,
                horizontal ? `${offset}px center` : `center ${offset}px`,
              );
              order = 0;
            }
          } else {
            spacing = step;
            // Bars grow out of the zero line in user space, so negative bars extend downward from it.
            const axis = horizontal ? "X" : "Y";
            const base = Number.isFinite(zero) ? zero : edgeOf(m.getAttribute("d") ?? "", horizontal);
            frames = /\baxylo-(area|line)\b/.test(cls)
              ? reveal()
              : (role === "bar" || role === "bin") && Number.isFinite(base)
                ? grow(
                    scale(0, axis),
                    horizontal ? `${base}px 0px` : `0px ${base}px`,
                    scale(1, axis),
                    "view-box",
                  )
                : bars.split(" ").includes(role)
                  ? axisGrow(horizontal)
                  : grow(scale(0.96));
          }
          // Backwards fill holds the first frame through the stagger delay; no forwards fill, so the driver's
          // own attributes win the moment the effect ends or is cancelled.
          const restrained = kind === "radar" || kind === "polarBar";
          const label = g && role === "slice-label";
          const motion = play(m, frames, {
            // Radar and polar bars only settle: a short radial grow, never a long zoom.
            duration: restrained ? Math.min(duration, 300) : label ? duration / 2 : duration,
            easing,
            // An area fill follows its line stroke by 60 ms so the outline leads the eye.
            delay:
              delay +
              Math.min(order * spacing, 180) +
              (kind === "area" && role === "area" ? 60 : 0) +
              (label ? duration : 0),
            fill: "backwards",
          });

          // An update during the entrance continues from the bar's grown fraction, or the stage's widened span.
          const snap =
            snapshots.get("axylo-" + role + (m.getAttribute("data-series") ?? "")) ?? owned.get(m);
          if (snap) snap.motion = motion;
          // An update during the sweep continues from where the clock hand has reached.
          const ring = g && role === "slice" && snapshots.get("slices");
          if (ring) {
            ring.motion = motion;
            ring.at = (p) => ring.to.map(([a, b]) => [a!, Math.max(a!, Math.min(b!, p * TURN))]);
          }
        }
      });

      return () => {
        offRender?.();
        stop();
        snapshots.clear();
      };
    },
  };
}
