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
  SEPARATOR,
  addLabel,
  fillForSlot,
  fitLabel,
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
import { layoutTiles, pickTreemap } from "../hierarchy/treemap/layout.js";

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
    renderHierarchy(state, env, svg, dirtyMask, "axylo-tile", (s, e, out, m, cache, paths, inks) => {
      const { root, end, drawn, slots } = cache;
      const g = layoutTiles(
        m,
        root,
        end,
        { x: 0, y: 0, width: e.width, height: e.height },
        { header: 16, padding: 2 },
      );
      for (let i = root; i < end; i++) {
        const slot = i - root;
        const x = g.x[slot]!,
          y = g.y[slot]!,
          w = g.w[slot]!,
          h = g.h[slot]!;
        if (!(w > 0 && h > 0)) continue;
        drawn[slot] = 1;
        const colorSlot = slots[slot]!;
        if (paths) {
          const p = m.parent[i]! - root;
          if (
            i > root &&
            slots[p] === colorSlot &&
            drawn[p] &&
            g.x[p] === x &&
            g.y[p] === y &&
            g.w[p] === w &&
            g.h[p] === h
          )
            continue;
          paths[colorSlot] += boxPath(x, y, w, h);
        } else {
          out.write("rect", {
            x,
            y,
            width: w,
            height: h,
            fill: fillForSlot(colorSlot),
            stroke: SEPARATOR,
            "stroke-width": 1,
            "data-index": i,
            class: "axylo-tile",
          });
          // A branch names itself in its 16 px header strip; without the strip its children cover it.
          if (!inks || i === root) continue;
          const branch = m.childStart[i + 1]! > m.childStart[i]!;
          const text = m.labels[i]!,
            cx = x + w / 2,
            cy = y + h / 2;
          if (branch) {
            if (g.header[slot]! >= 16 && w >= 38 && h >= 16)
              addLabel(out, "tile", fitLabel(text, w - 8, 6.2), x + 4, y + 8.5, inks[colorSlot]!, {
                "text-anchor": "start",
                "font-weight": 600,
              });
            continue;
          }
          // Squarified slivers run tall and thin, where a line across is cut to "Ge…" or
          // dropped; turned to read bottom-to-top, the long side shows more of the name.
          const across = w >= 34 && h >= 18 ? fitLabel(text, w - 8, 6.5) : "";
          const turned =
            across !== text && h > w && w >= 18 && h >= 34 ? fitLabel(text, h - 8, 6.5) : "";
          if (turned.length > across.length)
            addLabel(out, "tile", turned, cx, cy, inks[colorSlot]!, {
              transform: `rotate(-90 ${+cx.toFixed(2)} ${+cy.toFixed(2)})`,
            });
          else addLabel(out, "tile", across, cx, cy, inks[colorSlot]!);
        }
      }
      if (drawn[0]) s.plot = { left: 0, top: 0, width: e.width, height: e.height };
      s.focusAt = (i) => {
        const slot = i - root;
        return drawn[slot]
          ? { x: g.x[slot]!, y: g.y[slot]!, width: g.w[slot]!, height: g.h[slot]! }
          : null;
      };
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
