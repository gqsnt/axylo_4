// axylo/features/zoom: wheel zoom and drag pan on the x domain, through full updates.
import type { FeaturePlugin, ShellHost } from "../shell/contracts.js";
import type { LineOptions, LineState } from "../charts/line.js";
import { internalsOf, svgOf } from "../shell/runtime.js";

export interface ZoomCapability {
  reset(): void;
  setDomain(domain: readonly [number, number]): void;
  domain(): readonly [number, number] | null;
}
export interface ZoomOptions {
  readonly factor?: number;
}

// Internal, for axylo/sync: listeners for domain changes this capability actually applied (wheel, pan,
// setDomain, reset). Keyed by capability, filled only when sync subscribes, so a bare zoom pays one lookup.
const domainListeners = new WeakMap<object, Set<(domain: readonly [number, number] | null) => void>>();
/** Internal: subscribe to applied domain changes of one zoom capability; returns the unsubscribe. */
export function onZoomDomain(cap: ZoomCapability, listener: (domain: readonly [number, number] | null) => void): () => void {
  let set = domainListeners.get(cap);
  if (!set) domainListeners.set(cap, (set = new Set()));
  set.add(listener);
  return () => { set.delete(listener); };
}

function extent(x: ArrayLike<number>): [number, number] | null {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi > lo ? [lo, hi] : null;
}

// The columns the mount last committed, as views cut to the logical length. The shell's options() only advances
// on a full prepare, so rebuilding options from it would discard what a fast stream patch adopted.
function committedState(chart: object): LineState | null {
  const st = internalsOf(chart)?.state() as LineState | null | undefined;
  return st && st.x && st.ys && st.options && typeof st.n === "number" ? st : null;
}
function committedData(st: LineState | null): LineOptions["data"] | null {
  if (!st) return null;
  const n = st.n,
    cut = (c: ArrayLike<number>): ArrayLike<number> =>
      c.length === n
        ? c
        : c instanceof Float64Array
          ? c.subarray(0, n)
          : Array.prototype.slice.call(c, 0, n);
  const given = st.options.data.series;
  return {
    x: cut(st.x),
    series: st.ys.map((values, i) => ({ name: st.names[i], values: cut(values), color: given[i]?.color })),
  };
}

export function zoom(
  opts: ZoomOptions = {},
): FeaturePlugin<ShellHost<LineOptions, unknown, never>, ZoomCapability, "zoom"> {
  return {
    id: "zoom",
    setup(host) {
      const initialOptions = host.options();
      const initial = initialOptions.xDomain;
      let current: readonly [number, number] | null = initial ?? null;
      let svg: SVGSVGElement | null = null,
        drag: { x: number; d: readonly [number, number] } | null = null,
        gone = false;
      const apply = (d: readonly [number, number] | undefined): void => {
        if (d && !(Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0])) return;
        current = d ?? null;
        const o = host.options();
        // Keep what a fast stream patch committed; options() would restore the columns of the last full prepare. This reads
        // the mount's state, never the listener-bound svg, so a call before the ready reaction still keeps a streamed delta.
        host.chart.update({ ...o, data: committedData(committedState(host.chart)) || o.data, xDomain: d });
        for (const l of [...(domainListeners.get(capability) ?? [])]) l(current);
      };
      const base = (): readonly [number, number] | null => {
        if (current) return current;
        const st = committedState(host.chart),
          data = committedData(st);
        // A committed stream can hold a single x; its prepared x domain is then the only extent there is.
        return data ? (extent(data.x) ?? (st!.xDomain[1] > st!.xDomain[0] ? st!.xDomain : null)) : extent(host.options().data.x);
      };
      const width = (): number => svg?.getBoundingClientRect().width || 1;
      const wheel = (e: WheelEvent): void => {
        const d = base();
        if (!d || !svg) return;
        e.preventDefault();
        const k = e.deltaY > 0 ? (opts.factor ?? 1.2) : 1 / (opts.factor ?? 1.2);
        const f = (e.clientX - svg.getBoundingClientRect().left) / width();
        const pivot = d[0] + (d[1] - d[0]) * Math.min(1, Math.max(0, f));
        apply([pivot - (pivot - d[0]) * k, pivot + (d[1] - pivot) * k]);
      };
      const down = (e: PointerEvent): void => {
        const d = base();
        if (d) drag = { x: e.clientX, d };
      };
      const move = (e: PointerEvent): void => {
        if (!drag) return;
        const shift = ((drag.x - e.clientX) / width()) * (drag.d[1] - drag.d[0]);
        if (shift) apply([drag.d[0] + shift, drag.d[1] + shift]);
      };
      const up = (): void => {
        drag = null;
      };
      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = svgOf(host.chart);
          svg?.addEventListener("wheel", wheel, { passive: false });
          svg?.addEventListener("pointerdown", down);
          svg?.addEventListener("pointermove", move);
          svg?.addEventListener("pointerup", up);
        },
        () => {},
      );
      const capability: ZoomCapability = {
        reset: () => apply(initial),
        setDomain: (d) => apply([d[0], d[1]]),
        domain: () => current,
      };
      return {
        capability,
        cleanup() {
          gone = true;
          domainListeners.delete(capability);
          svg?.removeEventListener("wheel", wheel);
          svg?.removeEventListener("pointerdown", down);
          svg?.removeEventListener("pointermove", move);
          svg?.removeEventListener("pointerup", up);
          svg = null;
        },
      };
    },
  };
}
