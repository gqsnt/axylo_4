// axylo/features/tooltip: a lazy pointer readout. Nothing is created until the pointer first hits a point.
import type { FeaturePlugin, LookupIndex, ShellHost } from "../shell/contracts.js";
import { lookupOf, readPointOf, svgOf } from "../shell/runtime.js";

export interface TooltipOptions {
  /** Text for a hit; defaults to the lookup's reader, else the chart driver's keyboard reading of the point. */
  readonly text?: (index: number) => string | null;
  /** Hits farther than this many pixels are ignored. */
  readonly radius?: number;
}

/** Only what the tooltip touches, so it installs on any chart's host whatever its options and delta. */
export interface PointerHost {
  readonly element: HTMLElement;
  readonly chart: { readonly ready: Promise<void> };
  // Kept for source compatibility with hosts typed against earlier releases; the stage comes from the handle.
  options(): unknown;
}

type Readable = LookupIndex & { readonly read?: (index: number) => string | null };

export function tooltip(opts: TooltipOptions = {}): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      let svg: SVGSVGElement | null = null,
        tip: HTMLDivElement | null = null,
        gone = false;
      const radius = opts.radius ?? 40;
      const hide = (): void => {
        if (tip) tip.hidden = true;
      };
      const move = (e: PointerEvent): void => {
        if (!svg) return;
        const box = svg.getBoundingClientRect();
        const px = e.clientX - box.left,
          py = e.clientY - box.top;
        // The shell keys the lookup by host object, so the narrower view still reaches it.
        const lookup = lookupOf(host as unknown as ShellHost) as Readable | null;
        const hit = lookup?.hit(px, py);
        // Custom text wins, then the lookup's own reader, then the driver's keyboard reading (every chart has one);
        // an explicit null from the first available reader still suppresses the tip.
        const label =
          hit && hit.distance <= radius
            ? opts.text
              ? opts.text(hit.index)
              : lookup?.read
                ? lookup.read(hit.index)
                : (readPointOf(host.chart, hit.index)?.text ?? null)
            : null;
        if (!label) {
          hide();
          return;
        }
        const figure = svg.closest("figure") ?? host.element;
        if (!tip) {
          tip = svg.ownerDocument.createElement("div");
          tip.className = "axylo-tooltip";
          tip.setAttribute("role", "presentation");
          figure.append(tip);
        }
        tip.hidden = false;
        if (tip.textContent !== label) tip.textContent = label;
        // CSSOM writes stay CSP-safe; clamp so the box never leaves the figure.
        const fw = figure.clientWidth || box.width,
          fh = figure.clientHeight || box.height,
          tw = tip.offsetWidth || 0,
          th = tip.offsetHeight || 0;
        tip.style.left = `${Math.max(0, Math.min(px + 12, Math.max(0, fw - tw)))}px`;
        tip.style.top = `${Math.max(0, Math.min(py - 28, Math.max(0, fh - th)))}px`;
      };
      // The figure is attached only after setup returns, so the svg is looked up once the chart is ready.
      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = svgOf(host.chart);
          svg?.addEventListener("pointermove", move);
          svg?.addEventListener("pointerleave", hide);
        },
        () => {},
      );
      return () => {
        gone = true;
        svg?.removeEventListener("pointermove", move);
        svg?.removeEventListener("pointerleave", hide);
        tip?.remove();
        svg = tip = null;
      };
    },
  };
}
