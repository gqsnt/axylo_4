// axylo/features/animate: opt-in entrance motion through the Web Animations API only. Effects live outside
// the DOM (no style attribute, no <style>, no markup), so strict CSP, Trusted Types and export stay clean, and
// a cancelled or finished animation always leaves the mark exactly as the driver painted it.
import type { AnyFeature, ShellEvent } from "../shell/contracts.js";
import type { PolarState, PolarOptions } from "../charts/donut.js";
import type { GaugeState } from "../charts/gauge.js";
import type { HierarchyState } from "../charts/hierarchy-core.js";
import { internalsOf } from "../shell/runtime.js";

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

const bars = "bar bin stem target range connector wick candle-up candle-down volume-up volume-down";
const others =
  " line area area-line slice arc point cell tile node edge ribbon band needle track zone";
const scale = (n: number, axis = "") => `scale${axis}(${n})`;
const grow = (
  from: string,
  origin = "center",
  to = scale(1),
  box = "fill-box",
  peak?: string,
): Keyframe[] =>
  (peak ? [from, peak, to] : [from, to]).map((transform, i) => ({
    transform,
    opacity: Number(i > 0),
    transformBox: box,
    transformOrigin: origin,
  }));
const fade = () => [{ opacity: 0 }, { opacity: 1 }];
const pop = () => grow(scale(0), "center", scale(1), "fill-box", scale(1.12));
const axisGrow = (horizontal: boolean, origin = horizontal ? "left center" : "center bottom") => {
  const axis = horizontal ? "X" : "Y";
  return grow(scale(0, axis), origin, scale(1, axis));
};
const stroke = (length: number) =>
  [length, 0].map((offset) => ({
    strokeDasharray: String(length),
    strokeDashoffset: String(offset),
  }));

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
      let played = false;
      const running: Animation[] = [];

      const stop = (): void => {
        for (const a of running) a.cancel();
        running.length = 0;
      };

      const play = (): void => {
        const inner = internalsOf(host.chart);
        const svg = host.svg ?? inner?.svg;
        const view = svg?.ownerDocument.defaultView;
        const media = (q: string) => view?.matchMedia?.(q).matches;
        if (
          !svg ||
          duration <= 0 ||
          media("(prefers-reduced-motion: reduce)") ||
          media("(forced-colors: active)")
        )
          return;
        const kind = inner?.kind;
        const slices = kind === "donut" || kind === "pie";
        const names = bars + others + (slices ? " slice-label" : "");
        const marks = Array.from(
          svg.querySelectorAll<SVGGeometryElement>(".axylo-" + names.split(" ").join(",.axylo-")),
        );
        if (marks.length > 200) return;
        const state = inner?.state();
        const orientation = (host.options() as { orientation?: string } | null)?.orientation;
        const horizontal =
          orientation === "horizontal" ||
          (orientation !== "vertical" && (kind === "bullet" || kind === "dumbbell"));
        // A side legend shifts the donut/pie pivot. Other polar layouts center the plot in the viewBox.
        const pivot = slices && (state as PolarState<PolarOptions>).geometry;
        const radial = (from: string, to?: string) =>
          grow(from, pivot ? `${pivot.x}px ${pivot.y}px` : "center", to, "view-box");
        const sweep = (degrees: number, size: number) =>
          radial(`rotate(${degrees}deg) ${scale(size)}`, "rotate(0deg) scale(1)");
        const lines = marks.filter((m) => /\baxylo-(area-)?line\b/.test(m.getAttribute("class")!));
        // A tree packs N-1 edges into one path alongside N nodes.
        const draw =
          (kind === "tree" ? marks.length <= 50 : lines.length <= 12) &&
          lines.every((m) => typeof m.getTotalLength === "function");
        const chord = kind === "chord";

        const counts: Record<string, number> = {};

        // Preserve distinct starts across a dense specialized chart within the 180ms envelope.
        const beat = Math.min(step, 180 / (marks.length + 5));
        for (const m of marks) {
          if (typeof m.animate !== "function") continue;
          const attr = (name: string) => m.getAttribute(name);
          const cls = attr("class")!;
          const role = cls.split(" ")[0]!.slice(6);
          const id = attr("data-index");
          const index = Number(id);
          const count = counts[role] ?? 0;
          counts[role] = count + 1;
          let order = count;
          let spacing = beat;

          const length =
            ((kind === "gauge" && role === "arc") || (draw && lines.includes(m))) &&
            m.getTotalLength?.();
          let frames: Keyframe[];
          if (length) frames = stroke(length);
          else if (chord || slices) {
            const second = role === "ribbon" || role === "slice-label";
            if (second) {
              frames = role === "ribbon" ? radial(scale(0.85)) : fade();
              order += (chord ? (state as { n: number }).n : (counts.slice ?? 0)) + 5;
            } else frames = sweep(-36, 0.88);
            if (step) frames.splice(1, 0, { ...frames[second ? 0 : 1], offset: 0.55 });
          } else if (kind === "sunburst" || kind === "tree") {
            // Batched hierarchy paths represent hundreds of nodes without individual origins.
            if (role !== "edge" && id === null) continue;
            const model = (state as HierarchyState).model;
            order = model.depth[index]! + count / marks.length;
            if (role === "arc") frames = sweep(-12, 0.15);
            else if (role === "node") frames = pop();
            else if (role === "edge" && orientation === "radial") frames = radial(scale(0));
            else {
              const across = role === "edge" ? orientation !== "vertical" : horizontal;
              frames = axisGrow(across, across ? "left center" : "center top");
            }
          } else if (kind === "polarBar") frames = radial(scale(0.15));
          else if (kind === "radar") {
            frames = radial(scale(0.1));
            order = counts.area! - 1;
          } else if (kind === "gauge") {
            const g = state as GaugeState;
            frames =
              role === "needle"
                ? radial(
                    `rotate(${((g.start - g.end) * (g.shown - g.min)) / (g.max - g.min)}rad)`,
                    "rotate(0rad)",
                  )
                : fade();
          } else if (kind === "funnel") {
            frames = grow("translateY(-10px) scaleX(0.86)");
          } else if (kind === "treemap") {
            if (id === null) continue;
            frames = grow(scale(0.82));
          } else if (kind === "sankey") {
            const ribbon = role === "ribbon";
            order =
              2 *
                (state as { column: Int32Array }).column[
                  ribbon ? Number(attr("data-source")) : index
                ]! +
              Number(ribbon);
            frames = ribbon ? axisGrow(true) : fade();
          } else if (kind === "bullet") {
            order =
              (counts.bar ?? 0) +
              ({ range: 0, bar: 2, target: 5 } as Record<string, number>)[role]!;
            frames =
              role === "range"
                ? fade()
                : role === "target"
                  ? axisGrow(!horizontal, "center")
                  : axisGrow(horizontal);
          } else if (kind === "dumbbell" || kind === "lollipop") {
            if (role === "point") {
              frames = pop();
              order = kind === "lollipop" ? count + 5 : index + (attr("stroke") ? 6 : 0);
            } else if (kind === "dumbbell") {
              frames = connectors(attr("d")!, step > 0);
            } else {
              // Every subpath starts at the same projected zero, even for mixed-sign series.
              const parts = attr("d")!
                .slice(1)
                .split("M")
                .map((s) => s.split(/[,HV]/).map(Number));
              const base = parts[0]![horizontal ? 0 : 1]!;
              const offset = base - Math.min(base, ...parts.map((p) => p[2]!));
              frames = axisGrow(
                horizontal,
                horizontal ? `${offset}px center` : `center ${offset}px`,
              );
            }
          } else {
            spacing = step;
            frames = /\baxylo-(area|line)\b/.test(cls)
              ? axisGrow(true)
              : bars.split(" ").includes(role)
                ? axisGrow(horizontal)
                : grow(scale(0.96));
          }
          // Backwards fill holds the first frame through the stagger delay; no forwards fill, so the driver's
          // own attributes win the moment the effect ends or is cancelled.
          running.push(
            m.animate(frames, {
              duration,
              easing,
              delay: delay + Math.min(order * spacing, 180),
              fill: "backwards",
            }),
          );
        }
      };

      const offRender = host.chart.on?.("render", () => {
        // Only the first paint is an entrance; any later frame replaces the marks, so motion still in flight
        // would animate nodes that are no longer drawn.
        stop();
        if (!played) {
          played = true;
          play();
        }
      });

      return () => {
        offRender?.();
        stop();
      };
    },
  };
}
