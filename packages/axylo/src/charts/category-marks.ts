import type { KeyedMarks, SsrSeeds } from "../shell/adopt.js";
import { retainSvg } from "../shell/runtime.js";

/** Matching server marks receive their semantic keys on the first live paint. */
export function adoptCategoryMarks(svg: SVGSVGElement, _state: unknown, seeds: SsrSeeds) {
  seeds.keyed(svg, retainSvg);
}

export function categoryMarks(group: Element): KeyedMarks {
  return retainSvg(group);
}
