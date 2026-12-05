import { adoptRootCursor } from "./cursor.js";
// axylo/charts/treemap: the vNext treemap driver on axylo/shell; shares the typed-array hierarchy engine.
import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { TableDriver } from "../shell/runtime.js";
import { boxPath } from "./basic-core.js";
import {
  COMPOUND_THRESHOLD,
  PALETTE,
  SEPARATOR,
  addLabel,
  emitBatchedPaths,
  fillForSlot,
  fitLabel,
  labelInks,
  hierarchyFocusCoords,
  hierarchyGeometry,
  hierarchyKeyOf,
  hierarchyLookup,
  hierarchyNavigate,
  hierarchyPoint,
  hierarchyResolveKey,
  hierarchySummary,
  hierarchyTable,
  prepareHierarchy,
  renderHierarchy,
  type HierarchyOptions,
  type HierarchyPoint,
  type HierarchyState,
} from "./hierarchy-core.js";
import { layoutTreemap, pickTreemap } from "../hierarchy/treemap/layout.js";

export type TreemapOptions = HierarchyOptions;
export type TreemapPoint = HierarchyPoint;
export type TreemapState = HierarchyState<TreemapOptions>;

export const treemapDriver: TableDriver<TreemapOptions, TreemapState, TreemapPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "treemap",
  defaultLookupMode: "nearest",
  prepare: prepareHierarchy,
  measureAndRender: (state, env, svg, dirtyMask) =>
    renderHierarchy(state, env, svg, dirtyMask, (s, e, out, m, root, end, drawn, slots) => {
      const g = layoutTreemap(
        m,
        root,
        { x: 0, y: 0, width: e.width, height: e.height },
        { header: 16, padding: 2 },
      );
      const paths =
        end - root > COMPOUND_THRESHOLD ? new Array<string>(PALETTE.length + 1).fill("") : null;
      // Dense compound views stay label-free. Children start below a branch header strip and siblings never overlap,
      // so a label can follow its own tile.
      const inks = !paths && s.options.labels !== "none" && labelInks();
      for (let i = root; i < end; i++) {
        const x = g.x[i]!,
          y = g.y[i]!,
          w = g.w[i]!,
          h = g.h[i]!;
        if (!(w > 0 && h > 0)) continue;
        drawn[i - root] = 1;
        const slot = slots[i - root]!;
        if (paths) {
          const p = m.parent[i]!;
          if (
            i > root &&
            slots[p - root] === slot &&
            drawn[p - root] &&
            g.x[p] === x &&
            g.y[p] === y &&
            g.w[p] === w &&
            g.h[p] === h
          )
            continue;
          paths[slot] += boxPath(x, y, w, h);
        } else {
          out.write("rect", {
            x,
            y,
            width: w,
            height: h,
            fill: fillForSlot(slot),
            stroke: SEPARATOR,
            "stroke-width": 1,
            "data-index": i,
            class: "axylo-tile",
          });
          // A branch names itself in its 16 px header strip; without the strip its children cover it.
          if (!inks || i === root) continue;
          const branch = m.childStart[i + 1]! > m.childStart[i]!;
          if (branch ? g.header[i]! >= 16 && w >= 38 && h >= 16 : w >= 34 && h >= 18)
            addLabel(
              out,
              "tile",
              fitLabel(m.labels[i]!, w - 8, branch ? 6.2 : 6.5),
              branch ? x + 4 : x + w / 2,
              branch ? y + 8.5 : y + h / 2,
              inks[slot]!,
              branch ? { "text-anchor": "start", "font-weight": 600 } : {},
            );
        }
      }
      if (paths) emitBatchedPaths(out, paths, "axylo-tile");
      if (drawn[0]) s.plot = { left: 0, top: 0, width: e.width, height: e.height };
      s.focusAt = (i) =>
        drawn[i - root] ? { x: g.x[i]!, y: g.y[i]!, width: g.w[i]!, height: g.h[i]! } : null;
      s.pick = (x, y) => {
        let i = pickTreemap(m, g, x, y);
        while (i >= 0 && !drawn[i - root]) i = i === root ? -1 : m.parent[i]!;
        return i;
      };
    }),
  summary: (state) => hierarchySummary("Treemap", state),
  readPoint: hierarchyPoint,
  navigate: (state, index, key) => hierarchyNavigate(state, index, key, "treemap"),
  table: hierarchyTable,
  createLookup: hierarchyLookup,
  geometry: hierarchyGeometry,
  focusCoords: hierarchyFocusCoords,
  keyOf: hierarchyKeyOf,
  resolveKey: hierarchyResolveKey,
};

export type TreemapHost = ShellHost<TreemapOptions, TreemapPoint>;
type TreemapFeature = AnyFeature<TreemapHost>;

/** Mounts a treemap; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function treemap<const Features extends readonly TreemapFeature[]>(
  element: HTMLElement,
  options: TreemapOptions,
  extra: Omit<MountOptions<TreemapOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<TreemapOptions, TreemapPoint, CapabilitiesOf<Features>>;
export function treemap<const Features extends readonly TreemapFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: TreemapOptions,
  extra?: Omit<
    MountOptions<TreemapOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<TreemapOptions, TreemapPoint>;
export function treemap(
  element: HTMLElement,
  options: TreemapOptions,
  extra?: Omit<MountOptions<TreemapOptions, readonly TreemapFeature[] | undefined>, "options">,
): ShellChart<TreemapOptions, TreemapPoint> {
  return mount(element, treemapDriver, { ...extra, options: { ...options } });
}
