// Internal bridge between charts/line.ts and features/stream.ts so axylo/charts/line keeps a lean export surface.
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
} from "../shell/contracts.js";
import type { LineHost, LineOptions, LinePoint, LineState, LineStreamDelta } from "./line.js";

/** Options for the root line's editorial formatting and frame. */
export interface EditorialLineOptions extends LineOptions {
  readonly title?: string;
  readonly subtitle?: string;
  readonly source?: string;
  /** Epoch milliseconds, shown in this zone on the axis and in every reading. */
  readonly time?: boolean | { readonly timeZone?: string; readonly locale?: string };
  /** "$" prefixes, "%" suffixes, and other units follow after a space. */
  readonly unit?: string;
}

type LineFeature = AnyFeature<LineHost>;
type LineMount<Features extends readonly LineFeature[] | undefined> = Omit<
  MountOptions<LineOptions, Features>,
  "options"
>;

export interface EditorialLine {
  <const Features extends readonly LineFeature[]>(
    element: HTMLElement,
    options: EditorialLineOptions,
    extras: LineMount<Features & FeatureIdCheck<Features>> & {
      readonly features: Features & FeatureIdCheck<Features>;
    },
  ): ShellChart<LineOptions, LinePoint, CapabilitiesOf<Features>>;
  <const Features extends readonly LineFeature[] | undefined = undefined>(
    element: HTMLElement,
    options: EditorialLineOptions,
    extras?: LineMount<Features & FeatureIdCheck<NonNullable<Features>>>,
  ): ShellChart<LineOptions, LinePoint>;
}

export interface TrustedStreamDelta {
  readonly svg: Element;
  readonly gaps: number;
  paint(state: LineState, frame: NonNullable<LineState["spec"]>): boolean;
}

let trustedDeltas: WeakMap<LineStreamDelta, TrustedStreamDelta> | undefined;

export function brandStreamDelta(delta: LineStreamDelta, info: TrustedStreamDelta | null): void {
  if (info) (trustedDeltas ??= new WeakMap()).set(delta, info);
  else trustedDeltas?.delete(delta);
}

export function takeTrustedDelta(
  delta: LineStreamDelta,
  svg: Element,
): TrustedStreamDelta | undefined {
  const raw = trustedDeltas?.get(delta);
  if (raw?.svg !== svg) return undefined;
  trustedDeltas!.delete(delta);
  return raw;
}

let callbackSinks: DiagnosticSink[] | undefined;

export function inLineCallback(sink: DiagnosticSink): boolean {
  return !!callbackSinks?.includes(sink);
}

export function lineCallback<T>(sink: DiagnosticSink, call: () => T): T {
  const stack = (callbackSinks ??= []);
  stack.push(sink);
  try {
    return call();
  } finally {
    stack.pop();
  }
}
