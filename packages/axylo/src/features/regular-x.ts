/**
 * Implicit arithmetic x-axis descriptor (`x(i) = start + i * step`) for zero-allocation
 * regular time-series and signal data.
 *
 * Implements `ArrayLike<number>` via a lightweight Proxy so generic consumers (CSV export,
 * `Array.from`, legacy drivers) still work transparently, while cartesian fast paths detect
 * `isRegularX(x)` and use pure O(1) arithmetic without allocating or reading an x column.
 */

export interface RegularX extends ArrayLike<number> {
  readonly start: number;
  readonly step: number;
  readonly length: number;
}

interface RegularXBacking {
  readonly start: number;
  readonly step: number;
  readonly length: number;
}

function indexProp(prop: string | symbol, length: number): number {
  if (typeof prop !== "string") return -1;
  const i = Number(prop);
  return Number.isInteger(i) && i >= 0 && i < length && String(i) === prop ? i : -1;
}

const HANDLER: ProxyHandler<RegularXBacking> = {
  get(target, prop, receiver) {
    if (prop === "start") return target.start;
    if (prop === "step") return target.step;
    if (prop === "length") return target.length;
    const i = indexProp(prop, target.length);
    return i >= 0 ? target.start + i * target.step : Reflect.get(target, prop, receiver);
  },
  has(target, prop) {
    return indexProp(prop, target.length) >= 0 || prop in target;
  },
};

/** Type guard for a valid regular x descriptor (`start`, `step > 0`, integer `length >= 0`). */
export function isRegularX(x: unknown): x is RegularX {
  if (!x || typeof x !== "object") return false;
  const { start, step, length } = x as Partial<RegularX>;
  const fin = Number.isFinite;
  return (
    fin(start) &&
    fin(step) &&
    (step as number) > 0 &&
    Number.isInteger(length) &&
    (length as number) >= 0 &&
    (!length || fin((start as number) + ((length as number) - 1) * (step as number)))
  );
}

/** Creates an O(1)-memory regular x descriptor representing `start + i * step` for `0 <= i < length`. */
export function regularX(start: number, step: number, length: number): RegularX {
  const target: RegularXBacking = { start, step, length };
  if (!isRegularX(target)) {
    throw new RangeError(
      "regularX requires finite start, positive finite step, and non-negative integer length.",
    );
  }
  return new Proxy(Object.freeze(target), HANDLER) as RegularX;
}
