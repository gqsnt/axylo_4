// axylo/features/animate: opt-in entrance motion through the Web Animations API only. Effects live outside
// the DOM (no style attribute, no <style>, no markup), so strict CSP, Trusted Types and export stay clean, and
// a cancelled or finished animation always leaves the mark exactly as the driver painted it.
import type { AnyFeature, ShellEvent } from "../shell/contracts.js";
import { internalsOf, svgOf } from "../shell/runtime.js";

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

// Bar-like families grow from their baseline; the rest of the mark list fades and settles. Both the query and
// the bar test are built inside play(), so a bare import stays free of top-level work and bundles to 0 B.
const BARS = "bar bin stem target range connector wick candle-up candle-down volume-up volume-down";
const OTHERS = " line area area-line slice arc point cell tile node edge ribbon band";
// Beyond this many marks the entrance costs more frames than it is worth; the chart simply appears.
const MAX_MARKS = 200;
const MAX_DRAWN_LINES = 12;
const STAGGER_CAP = 180;

// Treemap tiles and sankey nodes also carry axylo-bar for shared styling, but they are areas, not bars.
const TILE = /\baxylo-(tile|node)\b/;
const LINE = /\baxylo-(area-)?line\b/;
// Lines, area fills and area outlines that are not drawn by dash offset glide in from the left.
const OUTLINE = /\baxylo-(area|line)\b/;
const RADIAL = /\baxylo-(slice|arc)\b/;
// Radar series are filled polygons around a centre; they read best scaling out from it like slices.
const RADIAL_KIND = /^(donut|pie|sunburst|gauge|radar|polarBar|chord)$/;

const grow = (from: string, to: string, transformOrigin: string): Keyframe[] => [
  { transform: from, opacity: 0, transformBox: "fill-box", transformOrigin },
  { transform: to, opacity: 1, transformBox: "fill-box", transformOrigin },
];

type Animatable = Element & {
  animate?: (k: Keyframe[], o: KeyframeAnimationOptions) => Animation;
  getTotalLength?: () => number;
};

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
      const s = options.stagger ?? true;
      const step = s === true ? 16 : s === false ? 0 : Math.max(0, s);
      let played = false;
      let running: Animation[] = [];

      const stop = (): void => {
        for (const a of running) a.cancel();
        running = [];
      };

      const play = (): void => {
        const svg = host.svg ?? svgOf(host.chart);
        const view = svg?.ownerDocument.defaultView;
        const media = (q: string): boolean => !!view?.matchMedia?.(q).matches;
        if (
          !svg ||
          duration <= 0 ||
          media("(prefers-reduced-motion: reduce)") ||
          media("(forced-colors: active)")
        )
          return;
        const marks = Array.from(
          svg.querySelectorAll((BARS + OTHERS).replace(/(^| )/g, ",.axylo-").slice(1)),
        ) as Animatable[];
        const bar = new RegExp(`\\baxylo-(${BARS.replace(/ /g, "|")})\\b`);
        // Marks without Element.animate (SSR, stubs) are skipped one by one in the loop below.
        if (marks.length > MAX_MARKS) return;
        const kind = internalsOf(host.chart)?.kind ?? "";
        const horizontal =
          (host.options() as { orientation?: string } | null)?.orientation === "horizontal";
        const lines = marks.filter((m) => LINE.test(m.getAttribute("class") ?? ""));
        const draw =
          lines.length <= MAX_DRAWN_LINES &&
          lines.every((m) => typeof m.getTotalLength === "function");
        // Each family staggers on its own count, so bars, lines, slices and points each start from the first.
        const counts = [0, 0, 0, 0];
        for (const m of marks) {
          if (typeof m.animate !== "function") continue;
          const cls = m.getAttribute("class") ?? "";
          const len = LINE.test(cls) && draw ? m.getTotalLength!() : 0;
          let family = 3;
          let frames: Keyframe[];
          if (bar.test(cls) && !TILE.test(cls)) {
            const axis = horizontal ? "X" : "Y";
            frames = grow(
              `scale${axis}(0)`,
              `scale${axis}(1)`,
              horizontal ? "left center" : "center bottom",
            );
            family = 0;
          } else if (len > 0) {
            frames = [
              { strokeDasharray: `${len}`, strokeDashoffset: `${len}` },
              { strokeDasharray: `${len}`, strokeDashoffset: "0" },
            ];
          } else if (OUTLINE.test(cls)) {
            frames = grow("scaleX(0)", "scaleX(1)", "left center");
          } else if (RADIAL.test(cls) || RADIAL_KIND.test(kind)) {
            frames = grow("scale(0.9)", "scale(1)", "center");
            family = 1;
          } else {
            frames = grow("scale(0.96)", "scale(1)", "center");
            family = 2;
          }
          const order = counts[family]!++;
          // Backwards fill holds the first frame through the stagger delay; no forwards fill, so the driver's
          // own attributes win the moment the effect ends or is cancelled.
          running.push(
            m.animate(frames, {
              duration,
              easing,
              delay: delay + Math.min(order * step, STAGGER_CAP),
              fill: "backwards",
            }),
          );
        }
      };

      const offRender = host.chart.on?.("render", () => {
        // Only the first paint is an entrance; any later frame replaces the marks, so motion still in flight
        // would animate nodes that are no longer drawn.
        stop();
        if (played) return;
        played = true;
        play();
      });

      return () => {
        offRender?.();
        stop();
      };
    },
  };
}
