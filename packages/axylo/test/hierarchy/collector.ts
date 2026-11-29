// A list sink for the kept hierarchy helpers (tree, nav, layout); the legacy diagnostics collector is retired.
import type { DiagnosticInput, DiagnosticSink } from '../../src/hierarchy/types';

export class DiagnosticCollector implements DiagnosticSink {
  readonly #list: DiagnosticInput[] = [];
  add(d: DiagnosticInput): void { this.#list.push(d); }
  inputs(): readonly DiagnosticInput[] { return this.#list; }
}
