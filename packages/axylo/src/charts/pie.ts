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
  adoptPolar,
  polarRender,
  polarSummary,
  polarRead,
  polarNavigate,
  polarTable,
  polarLookup,
  polarFocusCoords,
  polarHoverPath,
  polarKeyOf,
  polarResolveKey,
  preparePolar,
  type DonutSlice,
  type PolarOptions,
  type PolarState,
} from "./donut.js";
import { circleGeom, wrapPrepared } from "./polar-core.js";

export interface PieOptions extends PolarOptions {}
export interface PieSlice extends DonutSlice {}

export const pieDriver: TableDriver<PieOptions, PolarState<PieOptions>, PieSlice> = {
  cssTheme: true,
  adoptSvg: adoptPolar,
  kind: "pie",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(preparePolar(options, sink, 0, "pie")),
  measureAndRender: polarRender,
  summary: polarSummary,
  readPoint: polarRead,
  navigate: polarNavigate,
  table: polarTable,
  createLookup: polarLookup,
  geometry: circleGeom,
  focusCoords: polarFocusCoords,
  hoverPath: polarHoverPath,
  keyOf: polarKeyOf,
  resolveKey: polarResolveKey,
};

export type PieHost = ShellHost<PieOptions, PieSlice>;
type PieFeature = AnyFeature<PieHost>;

export function pie<const Features extends readonly PieFeature[]>(
  element: HTMLElement,
  options: PieOptions,
  extra: Omit<MountOptions<PieOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<PieOptions, PieSlice, CapabilitiesOf<Features>>;
export function pie<const Features extends readonly PieFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: PieOptions,
  extra?: Omit<
    MountOptions<PieOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<PieOptions, PieSlice>;
export function pie(
  element: HTMLElement,
  options: PieOptions,
  extra?: Omit<MountOptions<PieOptions, readonly PieFeature[] | undefined>, "options">,
): ShellChart<PieOptions, PieSlice> {
  return mount(element, pieDriver, { ...extra, options });
}
