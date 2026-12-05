import { adoptRootCursor } from "./cursor.js";
// axylo/charts/sunburst: the vNext sunburst driver on axylo/shell; shares the typed-array hierarchy engine.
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
import { layoutSunburst, pickSunburst, sectorPath } from "../hierarchy/sunburst/layout.js";

export type SunburstOptions = HierarchyOptions;
export type SunburstPoint = HierarchyPoint;
export type SunburstState = HierarchyState<SunburstOptions>;

export const sunburstDriver: TableDriver<SunburstOptions, SunburstState, SunburstPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "sunburst",
  defaultLookupMode: "nearest",
  prepare: prepareHierarchy,
  measureAndRender: (state, env, svg, dirtyMask) =>
    renderHierarchy(state, env, svg, dirtyMask, (s, e, out, m, root, end, drawn, slots) => {
      const cx = e.width / 2,
        cy = e.height / 2,
        rad = Math.min(cx, cy);
      const g = layoutSunburst(m, root, cx, cy, rad);
      const paths =
        end - root > COMPOUND_THRESHOLD ? new Array<string>(PALETTE.length + 1).fill("") : null;
      // Dense compound views stay label-free. Sectors never overlap, so a label can follow its own sector.
      const inks = !paths && s.options.labels !== "none" && labelInks();
      for (let i = root; i < end; i++) {
        const a0 = g.a0[i]!,
          a1 = g.a1[i]!,
          r0 = g.r0[i]!,
          r1 = g.r1[i]!;
        if (!(r1 > r0 && a1 > a0 && (a1 - a0) * r1 >= 0.5)) continue;
        drawn[i - root] = 1;
        const d = sectorPath(cx, cy, r0, r1, a0, a1),
          slot = slots[i - root]!;
        if (paths) paths[slot] += d;
        else
          out.write("path", {
            d,
            fill: fillForSlot(slot),
            stroke: SEPARATOR,
            "stroke-width": 1,
            "data-index": i,
            class: "axylo-arc",
          });
        if (!inks) continue;
        const da = a1 - a0,
          dr = r1 - r0,
          rm = (r0 + r1) / 2,
          arcW = da * rm,
          am = (a0 + a1) / 2,
          text = m.labels[i]!,
          ink = inks[slot]!;
        if (i === root) {
          if (!r0 && r1 >= 22) addLabel(out, "arc", fitLabel(text, r1 * 1.7, 6.2), cx, cy, ink);
          continue;
        }
        // An 11 px line must stay inside the sector: straight text drifts off the arc toward its ends, so the
        // room is also capped by the outer circle (tangential) or the wedge's inner narrowing (radial).
        const half = da < Math.PI ? Math.tan(da / 2) : Infinity;
        let room, turn;
        if (arcW >= 26 && dr >= 14 && arcW >= dr) {
          room = Math.min(
            arcW - 6,
            2 * Math.sqrt(Math.max(0, r1 * r1 - (rm + 5.5) ** 2)),
            2 * (rm - 5.5) * half,
          );
          turn = am;
        } else if (dr >= 28 && arcW >= 12) {
          room = Math.min(dr - 8, 2 * (rm - 5.5 / half));
          turn = am - Math.PI / 2;
        } else continue;
        const fitted = fitLabel(text, room, 6.2);
        if (!fitted) continue;
        // Upright: fold the rotation into (-90°, 90°] so no label reads upside down. Round to the written
        // precision first: folding -89.999° and then writing it as -90 would leave the interval.
        let deg = +((turn * 180) / Math.PI).toFixed(2);
        deg -= 180 * Math.ceil((deg - 90) / 180);
        const x = cx + Math.sin(am) * rm,
          y = cy - Math.cos(am) * rm;
        addLabel(out, "arc", fitted, x, y, ink, {
          transform: `rotate(${+deg.toFixed(2)} ${+x.toFixed(2)} ${+y.toFixed(2)})`,
        });
      }
      if (paths) emitBatchedPaths(out, paths, "axylo-arc");
      if (drawn[0]) s.plot = { left: cx - rad, top: cy - rad, width: rad * 2, height: rad * 2 };
      s.focusAt = (i) => {
        if (!drawn[i - root]) return null;
        const a0 = g.a0[i]!,
          a1 = g.a1[i]!,
          r0 = g.r0[i]!,
          r = !r0 && a1 - a0 >= 6.283 ? 0 : (r0 + g.r1[i]!) / 2,
          a = (a0 + a1) / 2;
        return { x: cx + Math.sin(a) * r, y: cy - Math.cos(a) * r, r: 6 };
      };
      s.hoverAt = (i) =>
        drawn[i - root] ? sectorPath(cx, cy, g.r0[i]!, g.r1[i]!, g.a0[i]!, g.a1[i]!) : null;
      s.pick = (x, y) => {
        const i = pickSunburst(m, g, x, y);
        return i >= 0 && drawn[i - root] ? i : -1;
      };
    }),
  summary: (state) => hierarchySummary("Sunburst", state),
  readPoint: hierarchyPoint,
  navigate: (state, index, key) => hierarchyNavigate(state, index, key, "sunburst"),
  table: hierarchyTable,
  createLookup: hierarchyLookup,
  geometry: hierarchyGeometry,
  focusCoords: hierarchyFocusCoords,
  hoverPath: (s, i) => s.hoverAt?.(i) ?? null,
  keyOf: hierarchyKeyOf,
  resolveKey: hierarchyResolveKey,
};

export type SunburstHost = ShellHost<SunburstOptions, SunburstPoint>;
type SunburstFeature = AnyFeature<SunburstHost>;

/** Mounts a sunburst; the same two overloads as `line()`, so capabilities are promised only for fixed lists. */
export function sunburst<const Features extends readonly SunburstFeature[]>(
  element: HTMLElement,
  options: SunburstOptions,
  extra: Omit<MountOptions<SunburstOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<SunburstOptions, SunburstPoint, CapabilitiesOf<Features>>;
export function sunburst<const Features extends readonly SunburstFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: SunburstOptions,
  extra?: Omit<
    MountOptions<SunburstOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<SunburstOptions, SunburstPoint>;
export function sunburst(
  element: HTMLElement,
  options: SunburstOptions,
  extra?: Omit<MountOptions<SunburstOptions, readonly SunburstFeature[] | undefined>, "options">,
): ShellChart<SunburstOptions, SunburstPoint> {
  return mount(element, sunburstDriver, { ...extra, options: { ...options } });
}
