// axylo/features/stream: a circular-buffer sliding window submitted via dual preallocated delta banks.
import type { FeaturePlugin, ShellHost } from "../shell/contracts.js";
import { internalsOf, lookupOf } from "../shell/runtime.js";
import { brandStreamDelta, inLineCallback } from "../charts/line-bridge.js";
import type { LineOptions, LinePoint, LineState, LineStreamDelta } from "../charts/line.js";
import { coordinate } from "../charts/cartesian-core.js";

export interface StreamOptions {
  readonly keep?: number;
  readonly series?: number;
}
export interface StreamCapability {
  append(x: number, ...ys: number[]): void;
  appendBatch(xs: ArrayLike<number>, ys: readonly ArrayLike<number>[]): void;
  length(): number;
}

interface Bank {
  readonly x: Float64Array;
  readonly ys: Float64Array[];
}

class Extrema {
  private readonly slots: Int32Array;
  private head = 0;
  private size = 0;

  constructor(
    keep: number,
    private readonly min: boolean,
  ) {
    this.slots = new Int32Array(keep);
  }

  push(slot: number, y: Float64Array, value: number, finite: boolean): void {
    const { slots } = this;
    const keep = slots.length;
    // A slot is reused only when it is the oldest sample, which can only be at the deque head.
    if (this.size && slots[this.head] === slot) {
      if (++this.head === keep) this.head = 0;
      this.size--;
    }
    if (!finite) return;
    while (this.size) {
      let idx = this.head + this.size - 1;
      if (idx >= keep) idx -= keep;
      const last = y[slots[idx]!]!;
      // Signed zero ties follow Math.min/Math.max so expiry preserves their exact result.
      if (last === 0 && value === 0) {
        if (this.min ? 1 / last <= 1 / value : 1 / last >= 1 / value) break;
      } else if (this.min ? last <= value : last >= value) break;
      this.size--;
    }
    let tail = this.head + this.size++;
    if (tail >= keep) tail -= keep;
    slots[tail] = slot;
  }

  value(y: Float64Array): number {
    return this.size ? y[this.slots[this.head]!]! : this.min ? Infinity : -Infinity;
  }
}

function copyRing(
  src: Float64Array,
  dst: Float64Array,
  head: number,
  count: number,
  keep: number,
): void {
  const tail = Math.min(count, keep - head);
  dst.set(src.subarray(head, head + tail));
  if (tail < count) dst.set(src.subarray(0, count - tail), tail);
}

const CHUNK = 32;
const SVG = "http://www.w3.org/2000/svg";

interface Tail {
  readonly group: Element;
  path?: Element;
  spare?: Element;
  d: string;
  point: string;
}
interface Chunks {
  readonly tails: Tail[];
  readonly ends: number[];
  readonly origin: number;
  readonly kx: number;
  lastMin: number;
  used: number;
  transform: string;
}

// Key by a child group so clearing the canonical frame also releases all detached chunk state.
let chunkGroups: WeakMap<Element, Chunks> | undefined;

function paintChunks(
  state: LineState,
  parent: Element,
  delta: LineStreamDelta,
  [x0, x1]: LineState["xDomain"],
  appended: number,
): boolean {
  const {
    plot,
    colors,
    yDomain: [y0, y1],
  } = state;
  const n = delta.count;
  // Dense windows need the canonical encoder's per-pixel envelope.
  if (!plot || !colors.length || state.options.xDomain || appended >= n || n > 2 * plot.width)
    return false;
  const span = x1 - x0;
  const kx = plot.width / span;
  const ky = plot.height / (y1 - y0);
  if (!(kx > 0 && ky > 0 && Number.isFinite(kx + ky))) return false;

  const groups = (chunkGroups ??= new WeakMap());
  const first = parent.children[0];
  let chunks = first && groups.get(first);
  const previousKx = chunks?.kx ?? plot.width / (state.xDomain[1] - state.xDomain[0]);
  const drift = Math.abs(kx - previousKx);
  // The absolute tolerance for tiny slopes must still keep visible coordinates within rounding error.
  if (
    drift > 1e-9 * Math.max(1, previousKx) ||
    drift * span > 0.04 ||
    (chunks && x0 < chunks.lastMin)
  )
    return false;
  let start = n - appended;
  let shift = chunks ? (chunks.origin - x0) * chunks.kx : 0;
  if (!chunks || Math.abs(shift) > 1e5) {
    // Reuse the canonical marks as the first chunks when entering translated mode.
    const paths = chunks ? [] : Array.from(parent.children);
    while (parent.lastElementChild) parent.lastElementChild.remove();
    const tails = colors.map((_, s): Tail => {
      const group = parent.ownerDocument.createElementNS(SVG, "g");
      group.setAttribute("data-series", String(s));
      parent.insertBefore(group, null);
      return { group, path: paths[s], d: "", point: "" };
    });
    chunks = { tails, ends: [], origin: x0, kx, lastMin: x0, used: CHUNK, transform: "" };
    groups.set(tails[0]!.group, chunks);
    start = 0;
    shift = 0;
  }

  const { tails, ends, origin, kx: kxC } = chunks;
  const transform = `translate(${coordinate(shift)},0)`;
  if (transform !== chunks.transform) {
    chunks.transform = transform;
    for (const { group } of tails) group.setAttribute("transform", transform);
  }
  while (ends[0]! < x0) {
    ends.shift();
    for (const tail of tails) {
      const dead = tail.group.children[0]!;
      dead.remove();
      tail.spare = dead;
    }
  }

  const bottom = plot.top + plot.height;
  const plotLeft = plot.left;
  const xArr = delta.x;
  for (let i = start; i < n;) {
    const fresh = chunks.used === CHUNK;
    if (fresh) chunks.used = 0;
    const end = Math.min(n, i + CHUNK - chunks.used);
    for (let s = 0; s < tails.length; s++) {
      const tail = tails[s]!;
      let point = tail.point;
      // The shared endpoint joins adjacent chunks; count only new samples toward each chunk's capacity.
      let d = fresh ? (point ? "M" + point : "") : tail.d;
      const y = delta.series[s]!;
      for (let k = i; k < end; k++) {
        const v = y[k]!;
        if (v - v === 0) {
          const next =
            coordinate(plotLeft + (xArr[k]! - origin) * kxC) +
            "," +
            coordinate(bottom - (v - y0) * ky);
          d += (point ? "L" : "M") + next;
          point = next;
        } else point = "";
      }
      if (fresh) {
        const spare = tail.spare;
        if (spare) {
          tail.spare = undefined;
          tail.path = spare;
          spare.setAttribute("d", d);
          tail.group.insertBefore(spare, null);
        } else {
          const old = tail.path;
          const p =
            old?.localName === "path" && !old.parentNode
              ? old
              : tail.group.ownerDocument.createElementNS(SVG, "path");
          if (p === old) p.removeAttribute("data-series");
          p.setAttribute("class", "axylo-line");
          p.setAttribute("fill", "none");
          p.setAttribute("stroke", colors[s]!);
          p.setAttribute("stroke-width", "2");
          p.setAttribute("stroke-linejoin", "round");
          p.setAttribute("stroke-linecap", "round");
          tail.path = p;
          p.setAttribute("d", d);
          tail.group.insertBefore(p, null);
        }
      } else if (d !== tail.d) tail.path!.setAttribute("d", d);
      tail.d = d;
      tail.point = point;
    }
    chunks.used += end - i;
    if (chunks.used === CHUNK) ends.push(xArr[end - 1]!);
    i = end;
  }
  chunks.lastMin = x0;
  return true;
}

export function stream(
  opts: StreamOptions = {},
): FeaturePlugin<ShellHost<LineOptions, LinePoint, LineStreamDelta>, StreamCapability, "stream"> {
  return {
    id: "stream",
    setup(host) {
      const mount = internalsOf(host.chart);
      const trustedSubmit = mount && mount.host === (host as unknown) ? (mount.host.submit as typeof host.submit) : undefined;
      let svg = trustedSubmit && mount?.svg;
      let checkHost = !trustedSubmit && mount?.kind === "line" && mount.element === host.element;
      const submitDelta = trustedSubmit ?? host.submit.bind(host);
      let keep = 600;
      if (opts.keep !== undefined) {
        if (!Number.isInteger(opts.keep) || opts.keep < 2) {
          host.sink.report(
            __DEV__
              ? {
                  code: "AX199",
                  severity: "error",
                  field: "keep",
                  message: `stream keep must be an integer >= 2; received ${String(opts.keep)}.`,
                }
              : { code: "AX199", severity: "error", field: "keep" },
          );
          keep = Number.isFinite(opts.keep) ? Math.max(2, Math.floor(opts.keep)) : 600;
        } else {
          keep = opts.keep;
        }
      }

      let width = host.options().data.series.length;
      if (opts.series !== undefined) {
        if (!Number.isInteger(opts.series) || opts.series < 0) {
          host.sink.report(
            __DEV__
              ? {
                  code: "AX199",
                  severity: "error",
                  field: "series",
                  message: `stream series must be a non-negative integer; received ${String(opts.series)}.`,
                }
              : { code: "AX199", severity: "error", field: "series" },
          );
        } else {
          width = opts.series;
        }
      }

      // Canonical circular buffer: mutated only after preflight validation succeeds.
      const ringX = new Float64Array(keep);
      const ringYs = Array.from({ length: width }, () => new Float64Array(keep));
      // Bounded scratch buffer for duplicate-X checks when incoming or retained X is not strictly ordered.
      const scratchX = new Float64Array(keep);
      const lows = ringYs.map(() => new Extrema(keep, true));
      const highs = ringYs.map(() => new Extrema(keep, false));
      let head = 0;
      let count = 0;
      let gaps = 0;
      let inversions = 0;

      const pushX = (value: number): number => {
        const full = count === keep;
        let slot = full ? head : head + count;
        if (slot >= keep) slot -= keep;
        if (full) {
          if (++head === keep) head = 0;
          if (ringX[slot]! >= ringX[head]!) inversions--;
        }
        if (count && ringX[slot ? slot - 1 : keep - 1]! >= value) inversions++;
        if (!full) count++;
        ringX[slot] = value;
        return slot;
      };
      const pushY = (s: number, slot: number, value: number, expired: boolean): void => {
        const y = ringYs[s]!;
        if (expired && y[slot]! - y[slot]! !== 0) gaps--;
        const finite = value - value === 0;
        if (!finite) gaps++;
        lows[s]!.push(slot, y, value, finite);
        highs[s]!.push(slot, y, value, finite);
        y[slot] = value;
      };

      const makeBank = (): Bank => ({
        x: new Float64Array(keep),
        ys: Array.from({ length: width }, () => new Float64Array(keep)),
      });
      // Two preallocated contiguous delta banks: steady-state fast patches alternate without allocating,
      // and the bank currently borrowed by the chart is never overwritten.
      const banks: [Bank, Bank] = [makeBank(), makeBank()];
      let borrowed: Bank | null = null;
      let active = false;
      let pending: (() => void)[] | undefined;
      let last: LineStreamDelta | undefined;
      let replacement: LineOptions | undefined;

      const reportDuplicateX = (index: number, value: number): void => {
        host.sink.report(
          __DEV__
            ? {
                code: "AX108",
                severity: "error",
                field: "x",
                index,
                message: `x holds the value ${value} twice; a line cannot pass through both.`,
              }
            : { code: "AX108", severity: "error", field: "x", index },
        );
      };

      const retainedGaps = (drop: number): number => {
        let bad = gaps;
        if (bad && drop) {
          for (const ring of ringYs) {
            for (let i = 0; i < drop; i++) {
              if (!Number.isFinite(ring[(head + i) % keep]!)) bad--;
            }
          }
        }
        return bad;
      };

      const rejectGaps = (bad: number): void => {
        const diagnostic = {
          code: "AX103",
          severity: "warning",
          field: "series",
          count: bad,
        } as const;
        host.sink.report(
          __DEV__
            ? { ...diagnostic, message: `${bad} values are NaN or infinite and are drawn as gaps.` }
            : diagnostic,
        );
      };

      const checkShuffledDuplicates = (
        retain: number,
        drop: number,
        incomingX: ArrayLike<number>,
        incomingStart: number,
        incomingLen: number,
      ): number | null => {
        for (let i = 0; i < retain; i++) scratchX[i] = ringX[(head + drop + i) % keep]!;
        for (let i = 0; i < incomingLen; i++) scratchX[retain + i] = incomingX[incomingStart + i]!;
        const total = retain + incomingLen;
        scratchX.subarray(0, total).sort();
        for (let i = 1; i < total; i++) {
          if (scratchX[i] === scratchX[i - 1]) return scratchX[i]!;
        }
        return null;
      };

      const submit = (appended: number): void => {
        const deferred = active || inLineCallback(host.sink);
        const slot = banks[0] === borrowed ? 1 : 0;
        const bank = deferred || pending?.length ? makeBank() : banks[slot];
        copyRing(ringX, bank.x, head, count, keep);

        let xMin = bank.x[0]!;
        let xMax = bank.x[count - 1]!;
        if (inversions) {
          xMin = Infinity;
          xMax = -Infinity;
          for (let i = 0; i < count; i++) {
            const xv = bank.x[i]!;
            if (xv < xMin) xMin = xv;
            if (xv > xMax) xMax = xv;
          }
        }

        let ymin = Infinity;
        let ymax = -Infinity;
        for (let s = 0; s < width; s++) {
          const src = ringYs[s]!;
          copyRing(src, bank.ys[s]!, head, count, keep);
          ymin = Math.min(ymin, lows[s]!.value(src));
          ymax = Math.max(ymax, highs[s]!.value(src));
        }

        const delta: LineStreamDelta = {
          x: bank.x,
          series: bank.ys,
          count,
          xMin,
          xMax,
          yMin: ymin,
          yMax: ymax,
        };
        const ordered = inversions ? 0 : appended;
        if (deferred || pending?.length) {
          const queue = (pending ??= []);
          const bad = gaps;
          queue.push(() => send(delta, bank, slot, ordered, bad));
          if (!active) {
            if (!deferred) flush();
            // Shell-driven callbacks have no outer stream submit to resume this queue.
            else if (queue.length === 1) queueMicrotask(flush);
          }
          return;
        }
        active = true;
        try {
          send(delta, bank, slot, ordered, gaps);
        } finally {
          active = false;
          if (pending?.length) flush();
        }
      };

      const flush = (): void => {
        if (active || !pending?.length) return;
        active = true;
        try {
          while (pending.length) pending.shift()!();
        } finally {
          active = false;
        }
      };

      const send = (
        delta: LineStreamDelta,
        bank: Bank,
        slot: 0 | 1,
        appended: number,
        bad: number,
      ): void => {
        const predecessor = last;
        const previousOptions = replacement;
        last = delta;
        replacement = undefined;
        let rebuilt = false;
        let synchronous = true;
        if (checkHost) {
          const state = mount!.state() as LineState;
          if (state.plot) {
            // Direct mounts have no line() setup wrapper. Authenticate the runtime host once.
            checkHost = false;
            if (state.sink === host.sink && lookupOf(host)) svg = mount!.svg;
          }
        }
        if (svg && appended) {
          brandStreamDelta(delta, {
            svg,
            gaps: bad,
            paint: (state, series, domain) =>
              synchronous &&
              !!predecessor &&
              (state.delta === predecessor ||
                (state.delta === undefined && state.options === previousOptions)) &&
              paintChunks(state, series, delta, domain, appended),
          });
        }
        try {
          submitDelta(delta, () => {
            rebuilt = true;
            brandStreamDelta(delta, null);
            const n = delta.count;
            const prev = host.options();
            const next = {
              ...prev,
              data: {
                x: delta.x.slice(0, n),
                series: delta.series.map((y, s) => ({
                  ...prev.data.series[s],
                  values: y.slice(0, n),
                })),
              },
            };
            if (last === delta) replacement = next;
            return next;
          });
        } finally {
          synchronous = false;
          if ((mount?.state() as LineState | undefined)?.x === bank.x) borrowed = bank;
          else if (!rebuilt && banks[slot] === bank) {
            // Queued snapshots can become live on replay; retire their bank before the next append.
            banks[slot] = makeBank();
          }
          // A fallback may be rejected, so the previously borrowed bank stays protected.
        }
      };

      return {
        capability: {
          append(xv, ...values) {
            if (xv - xv !== 0) {
              host.sink.report(
                __DEV__
                  ? {
                      code: "AX103",
                      severity: "error",
                      field: "x",
                      index: 0,
                      message: "x[0] is not a finite number; x positions cannot have gaps.",
                    }
                  : { code: "AX103", severity: "error", field: "x", index: 0 },
              );
              return;
            }
            const retain = Math.min(count, keep - 1);
            const drop = count - retain;
            if (host.options().strict) {
              let badY = retainedGaps(drop);
              for (let s = 0; s < width; s++) {
                if (!Number.isFinite(values[s] ?? NaN)) badY++;
              }
              if (badY > 0) {
                rejectGaps(badY);
                return;
              }
            }

            if (retain > 0) {
              let lastIdx = head + count - 1;
              if (lastIdx >= keep) lastIdx -= keep;
              const lastOld = ringX[lastIdx]!;
              if (inversions || xv <= lastOld) {
                // Shuffled or non-increasing X: bounded check over final keep-window.
                for (let i = 0; i < retain; i++) scratchX[i] = ringX[(head + drop + i) % keep]!;
                scratchX[retain] = xv;
                const total = retain + 1;
                scratchX.subarray(0, total).sort();
                for (let i = 1; i < total; i++) {
                  if (scratchX[i] === scratchX[i - 1]) {
                    reportDuplicateX(0, scratchX[i]!);
                    return;
                  }
                }
              }
            }

            const expired = count === keep;
            const idx = pushX(xv);
            for (let s = 0; s < width; s++) pushY(s, idx, values[s] ?? NaN, expired);
            submit(1);
          },
          appendBatch(xs, columns) {
            const len = xs.length;
            if (!len) return;
            if (columns.length !== width) {
              host.sink.report(
                __DEV__
                  ? {
                      code: "AX100",
                      severity: "error",
                      field: "series",
                      count: columns.length,
                      message: `Expected ${width} series columns but received ${columns.length}.`,
                    }
                  : { code: "AX100", severity: "error", field: "series", count: columns.length },
              );
              return;
            }
            for (let s = 0; s < width; s++) {
              const col = columns[s];
              if (!col || col.length !== len) {
                const colLen = col ? col.length : 0;
                host.sink.report(
                  __DEV__
                    ? {
                        code: "AX100",
                        severity: "error",
                        field: `series[${s}].values`,
                        count: colLen,
                        message: `x has ${len} values but series[${s}] has ${colLen}.`,
                      }
                    : {
                        code: "AX100",
                        severity: "error",
                        field: `series[${s}].values`,
                        count: colLen,
                      },
                );
                return;
              }
            }

            const incomingStart = len > keep ? len - keep : 0;
            const incomingLen = len - incomingStart;
            // ArrayLike can expose getters or alias borrowed columns. Validate the values we will commit.
            const batchX = new Float64Array(incomingLen);
            const batchYs = ringYs.map(() => new Float64Array(incomingLen));
            const strict = !!host.options().strict;
            let badY = 0;
            for (let i = 0; i < len; i++) {
              const xv = xs[i]!;
              if (!Number.isFinite(xv)) {
                host.sink.report(
                  __DEV__
                    ? {
                        code: "AX103",
                        severity: "error",
                        field: "x",
                        index: i,
                        message: `x[${i}] is not a finite number; x positions cannot have gaps.`,
                      }
                    : { code: "AX103", severity: "error", field: "x", index: i },
                );
                return;
              }
              const at = i - incomingStart;
              if (at >= 0) batchX[at] = xv;
              if (at >= 0 || strict)
                for (let s = 0; s < width; s++) {
                  const y = columns[s]![i]!;
                  if (strict && !Number.isFinite(y)) badY++;
                  if (at >= 0) batchYs[s]![at] = y;
                }
            }
            const retain = Math.min(count, keep - incomingLen);
            const drop = count - retain;
            if (strict) badY += retainedGaps(drop);
            if (badY > 0) {
              rejectGaps(badY);
              return;
            }

            // Allocation-free ordered fast check over the final keep-window.
            let ordered = retain === 0 || !inversions;
            if (ordered && retain > 0) {
              const lastOld = ringX[(head + count - 1) % keep]!;
              if (!(batchX[0]! > lastOld)) ordered = false;
            }
            if (ordered) {
              for (let i = 1; i < incomingLen; i++) {
                if (!(batchX[i]! > batchX[i - 1]!)) {
                  ordered = false;
                  break;
                }
              }
            }
            if (!ordered) {
              const dup = checkShuffledDuplicates(retain, drop, batchX, 0, incomingLen);
              if (dup !== null) {
                reportDuplicateX(incomingStart, dup);
                return;
              }
            }

            for (let i = 0; i < incomingLen; i++) {
              const expired = count === keep;
              const idx = pushX(batchX[i]!);
              for (let s = 0; s < width; s++) pushY(s, idx, batchYs[s]![i]!, expired);
            }
            submit(incomingLen);
          },
          length: () => count,
        },
      };
    },
  };
}
