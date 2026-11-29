// axylo/charts/sunburst: the vNext sunburst driver on axylo/shell; shares the typed-array hierarchy engine.
import type { AnyFeature, CapabilitiesOf, FeatureIdCheck, MountOptions, ShellChart, ShellHost } from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import { subtreeEnd } from "../hierarchy/tree.js";
import {
  COMPOUND_THRESHOLD, PALETTE, SEPARATOR, colorSlots, fillForSlot,
  hierarchyLookup, hierarchyNavigate, hierarchyPoint, hierarchySummary, hierarchyTable,
  isEmptyView, prepareHierarchy, prepareSvg, renderEmpty,
  type HierarchyOptions, type HierarchyPoint, type HierarchyState,
} from "./hierarchy-core.js";
import { layoutSunburst, pickSunburst, sectorPath } from "../hierarchy/sunburst/layout.js";

export type SunburstOptions = HierarchyOptions;
export type SunburstPoint = HierarchyPoint;
export type SunburstState = HierarchyState<SunburstOptions>;

export const sunburstDriver: TableDriver<SunburstOptions, SunburstState, SunburstPoint> = {
  cssTheme: true,
  kind: "sunburst",
  prepare: prepareHierarchy,
  measureAndRender(state, env, svg, dirtyMask) {
    if ((dirtyMask & 3) === 0 && state.pick !== null) return;
    const m = state.model, root = state.rootIndex;
    const el = prepareSvg(svg, env.width, env.height);
    if (isEmptyView(m, root)) {
      renderEmpty(svg, env.width, env.height, el);
      state.pick = () => -1;
      return;
    }
    const cx = env.width / 2, cy = env.height / 2;
    const g = layoutSunburst(m, root, cx, cy, Math.max(0, Math.min(cx, cy)));
    const drawn = new Uint8Array(m.count);
    const end = subtreeEnd(m, root);
    const slots = colorSlots(m, root, end);
    if (end - root <= COMPOUND_THRESHOLD) {
      for (let i = root; i < end; i++) {
        const a0 = g.a0[i]!, a1 = g.a1[i]!, r0 = g.r0[i]!, r1 = g.r1[i]!;
        if (!(r1 > r0) || !(a1 - a0 > 0) || !((a1 - a0) * r1 >= 0.5)) continue;
        drawn[i] = 1;
        svg.insertBefore(el("path", {
          d: sectorPath(cx, cy, r0, r1, a0, a1),
          fill: fillForSlot(slots[i - root]!), stroke: SEPARATOR, "stroke-width": 1,
          "data-index": i, class: "axylo-arc",
        }), null);
      }
    } else {
      const slotCount = PALETTE.length + 1;
      const paths = new Array<string>(slotCount).fill("");
      for (let i = root; i < end; i++) {
        const a0 = g.a0[i]!, a1 = g.a1[i]!, r0 = g.r0[i]!, r1 = g.r1[i]!;
        if (!(r1 > r0) || !(a1 - a0 > 0) || !((a1 - a0) * r1 >= 0.5)) continue;
        drawn[i] = 1;
        paths[slots[i - root]!] += sectorPath(cx, cy, r0, r1, a0, a1);
      }
      for (let s = 0; s < slotCount; s++) {
        if (!paths[s]) continue;
        svg.insertBefore(el("path", { d: paths[s]!, fill: fillForSlot(s), stroke: SEPARATOR, "stroke-width": 1, class: "axylo-arc" }), null);
      }
    }
    // Never fall back to a parent in a different ring: a miss in a skipped sliver must miss.
    state.pick = (x, y) => {
      const i = pickSunburst(m, g, x, y);
      return i >= 0 && drawn[i] ? i : -1;
    };
  },
  summary: (state) => hierarchySummary("Sunburst", state),
  readPoint: hierarchyPoint,
  navigate: (state, index, key) => hierarchyNavigate(state, index, key, "sunburst"),
  table: hierarchyTable,
  createLookup: hierarchyLookup,
};

export type SunburstHost = ShellHost<SunburstOptions, SunburstPoint>;
type SunburstFeature = AnyFeature<SunburstHost>;

/** Mounts a sunburst; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function sunburst<const Features extends readonly SunburstFeature[]>(
  element: HTMLElement,
  options: SunburstOptions,
  extra: Omit<MountOptions<SunburstOptions, Features & FeatureIdCheck<Features>>, "options"> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<SunburstOptions, SunburstPoint, CapabilitiesOf<Features>>;
export function sunburst<const Features extends readonly SunburstFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: SunburstOptions,
  extra?: Omit<MountOptions<SunburstOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<SunburstOptions, SunburstPoint>;
export function sunburst(
  element: HTMLElement,
  options: SunburstOptions,
  extra?: Omit<MountOptions<SunburstOptions, readonly SunburstFeature[] | undefined>, "options">,
): ShellChart<SunburstOptions, SunburstPoint> {
  return mount(element, sunburstDriver, { ...extra, options: { ...options } });
}
