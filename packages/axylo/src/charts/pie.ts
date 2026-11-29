import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import {
  polarRender,
  polarSummary,
  polarRead,
  polarNavigate,
  polarTable,
  polarLookup,
  preparePolar,
  type DonutSlice,
  type PolarOptions,
  type PolarState,
} from "./donut.js";

export interface PieOptions extends PolarOptions {}
export interface PieSlice extends DonutSlice {}

export const pieDriver: TableDriver<PieOptions, PolarState<PieOptions>, PieSlice> = {
  cssTheme: true,
  kind: "pie",
  prepare(options, sink) {
    const state = preparePolar(options, sink, 0, "pie");
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: polarRender,
  summary: polarSummary,
  readPoint: polarRead,
  navigate: polarNavigate,
  table: polarTable,
  createLookup: polarLookup,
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
