// axylo/charts/treemap: the vNext treemap driver on axylo/shell; shares the typed-array hierarchy engine.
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
import { layoutTreemap, pickTreemap } from "../hierarchy/treemap/layout.js";

export type TreemapOptions = HierarchyOptions;
export type TreemapPoint = HierarchyPoint;
export type TreemapState = HierarchyState<TreemapOptions>;

export const treemapDriver: TableDriver<TreemapOptions, TreemapState, TreemapPoint> = {
  cssTheme: true,
  kind: "treemap",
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
    const g = layoutTreemap(m, root, { x: 0, y: 0, width: env.width, height: env.height }, { header: 16, padding: 2 });
    const drawn = new Uint8Array(m.count);
    const end = subtreeEnd(m, root);
    const slots = colorSlots(m, root, end);
    if (end - root <= COMPOUND_THRESHOLD) {
      for (let i = root; i < end; i++) {
        const w = g.w[i]!, h = g.h[i]!;
        if (!(w > 0 && h > 0)) continue;
        drawn[i] = 1;
        svg.insertBefore(el("rect", {
          x: g.x[i]!, y: g.y[i]!, width: w, height: h,
          fill: fillForSlot(slots[i - root]!), stroke: SEPARATOR, "stroke-width": 1,
          "data-index": i, class: "axylo-tile",
        }), null);
      }
    } else {
      // Batch per slot only: root (slot 0) goes first; top-level families are disjoint and descendants share their family fill.
      const slotCount = PALETTE.length + 1;
      const paths = new Array<string>(slotCount).fill("");
      for (let i = root; i < end; i++) {
        const x = g.x[i]!, y = g.y[i]!, w = g.w[i]!, h = g.h[i]!;
        if (!(w > 0 && h > 0)) continue;
        drawn[i] = 1;
        const slot = slots[i - root]!;
        const p = m.parent[i]!;
        // Coalesce identical parent/child rectangles within the same slot while keeping the deepest node hittable.
        if (i > root && slots[p - root] === slot && drawn[p] && g.x[p] === x && g.y[p] === y && g.w[p] === w && g.h[p] === h) continue;
        paths[slot] += `M${x},${y}h${w}v${h}h${-w}Z`;
      }
      for (let s = 0; s < slotCount; s++) {
        const path = paths[s]!;
        if (!path) continue;
        svg.insertBefore(el("path", { d: path, fill: fillForSlot(s), stroke: SEPARATOR, "stroke-width": 1, class: "axylo-tile" }), null);
      }
    }
    state.pick = (x, y) => {
      let i = pickTreemap(m, g, x, y);
      while (i >= 0 && !drawn[i]) i = i === root ? -1 : m.parent[i]!;
      return i;
    };
  },
  summary: (state) => hierarchySummary("Treemap", state),
  readPoint: hierarchyPoint,
  navigate: (state, index, key) => hierarchyNavigate(state, index, key, "treemap"),
  table: hierarchyTable,
  createLookup: hierarchyLookup,
};

export type TreemapHost = ShellHost<TreemapOptions, TreemapPoint>;
type TreemapFeature = AnyFeature<TreemapHost>;

/** Mounts a treemap; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function treemap<const Features extends readonly TreemapFeature[]>(
  element: HTMLElement,
  options: TreemapOptions,
  extra: Omit<MountOptions<TreemapOptions, Features & FeatureIdCheck<Features>>, "options"> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<TreemapOptions, TreemapPoint, CapabilitiesOf<Features>>;
export function treemap<const Features extends readonly TreemapFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: TreemapOptions,
  extra?: Omit<MountOptions<TreemapOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<TreemapOptions, TreemapPoint>;
export function treemap(
  element: HTMLElement,
  options: TreemapOptions,
  extra?: Omit<MountOptions<TreemapOptions, readonly TreemapFeature[] | undefined>, "options">,
): ShellChart<TreemapOptions, TreemapPoint> {
  return mount(element, treemapDriver, { ...extra, options: { ...options } });
}
