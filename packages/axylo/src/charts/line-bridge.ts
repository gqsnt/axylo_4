// Internal bridge between charts/line.ts and features/stream.ts so axylo/charts/line keeps a lean export surface.
import type { DiagnosticSink } from "../shell/contracts.js";
import type { LineState, LineStreamDelta } from "./line.js";

export interface TrustedStreamDelta {
  readonly svg: Element;
  readonly gaps: number;
  paint(state: LineState, series: Element, domain: LineState["xDomain"]): boolean;
}

let trustedDeltas: WeakMap<LineStreamDelta, TrustedStreamDelta> | undefined;

export function brandStreamDelta(delta: LineStreamDelta, info: TrustedStreamDelta | null): void {
  if (info) (trustedDeltas ??= new WeakMap()).set(delta, info);
  else trustedDeltas?.delete(delta);
}

export function takeTrustedDelta(delta: LineStreamDelta, svg: Element): TrustedStreamDelta | undefined {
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
