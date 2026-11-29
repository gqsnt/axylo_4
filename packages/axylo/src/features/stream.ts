// axylo/features/stream: a circular-buffer sliding window submitted via dual preallocated delta banks.
import type { FeaturePlugin, ShellHost } from "../shell/contracts.js";
import {
  deltaAccepted,
  type LineOptions,
  type LinePoint,
  type LineStreamDelta,
} from "../charts/line.js";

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

function copyRing(
  src: Float64Array,
  dst: Float64Array,
  head: number,
  count: number,
  keep: number,
): void {
  const tail = Math.min(count, keep - head);
  for (let i = 0; i < tail; i++) dst[i] = src[head + i]!;
  for (let i = 0; i < count - tail; i++) dst[tail + i] = src[i]!;
}

export function stream(
  opts: StreamOptions = {},
): FeaturePlugin<ShellHost<LineOptions, LinePoint, LineStreamDelta>, StreamCapability, "stream"> {
  return {
    id: "stream",
    setup(host) {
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
      let head = 0;
      let count = 0;
      let ringSorted = true;

      const makeBank = (): Bank => ({
        x: new Float64Array(keep),
        ys: Array.from({ length: width }, () => new Float64Array(keep)),
      });
      // Two preallocated contiguous delta banks: steady-state fast patches alternate without allocating,
      // and the bank currently borrowed by the chart is never overwritten.
      const banks: [Bank, Bank] = [makeBank(), makeBank()];
      let borrowed: Bank | null = null;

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

      const countRetainedNonFinite = (retain: number, drop: number): number => {
        let bad = 0;
        for (let s = 0; s < width; s++) {
          const ring = ringYs[s]!;
          for (let i = 0; i < retain; i++) {
            if (!Number.isFinite(ring[(head + drop + i) % keep]!)) bad++;
          }
        }
        return bad;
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

      const submit = (): void => {
        const slot = banks[0] === borrowed ? 1 : 0;
        const bank = banks[slot];
        copyRing(ringX, bank.x, head, count, keep);

        let xMin = bank.x[0]!;
        let xMax = bank.x[count - 1]!;
        if (!ringSorted) {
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
        const tail = Math.min(count, keep - head);
        for (let s = 0; s < width; s++) {
          const src = ringYs[s]!;
          const dst = bank.ys[s]!;
          for (let i = 0; i < tail; i++) {
            const v = src[head + i]!;
            dst[i] = v;
            if (v < ymin) ymin = v;
            if (v > ymax) ymax = v;
          }
          for (let i = 0; i < count - tail; i++) {
            const v = src[i]!;
            dst[tail + i] = v;
            if (v < ymin) ymin = v;
            if (v > ymax) ymax = v;
          }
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
        let rebuilt = false;
        host.submit(delta, () => {
          rebuilt = true;
          const n = delta.count;
          const prev = host.options();
          return {
            ...prev,
            data: {
              x: delta.x.slice(0, n),
              series: delta.series.map((y, s) => ({
                ...prev.data.series[s],
                values: y.slice(0, n),
              })),
            },
          };
        });
        if (deltaAccepted(delta)) {
          borrowed = bank;
        } else if (!rebuilt) {
          // Queued behind a pending render: retire this bank so its arrays and count remain stable.
          banks[slot] = makeBank();
        }
        // When rebuilt is true (next() ran), keep `borrowed` protected: the shell may reject
        // fallback and keep the previous borrowed bank live until a later acknowledged fast commit.
      };

      return {
        capability: {
          append(xv, ...values) {
            if (!Number.isFinite(xv)) {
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
              let badY = countRetainedNonFinite(retain, drop);
              for (let s = 0; s < width; s++) {
                if (!Number.isFinite(values[s] ?? NaN)) badY++;
              }
              if (badY > 0) {
                host.sink.report(
                  __DEV__
                    ? {
                        code: "AX103",
                        severity: "warning",
                        field: "series",
                        count: badY,
                        message: `${badY} values are NaN or infinite and are drawn as gaps.`,
                      }
                    : { code: "AX103", severity: "warning", field: "series", count: badY },
                );
                return;
              }
            }

            let nextSorted = true;
            if (retain > 0) {
              const lastOld = ringX[(head + count - 1) % keep]!;
              if (ringSorted && xv > lastOld) {
                nextSorted = true;
              } else if (ringSorted && xv === lastOld) {
                reportDuplicateX(0, xv);
                return;
              } else {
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
                nextSorted = false;
              }
            }

            const idx = count < keep ? (head + count) % keep : head;
            if (count < keep) count++;
            else head = (head + 1) % keep;
            ringX[idx] = xv;
            for (let s = 0; s < width; s++) ringYs[s]![idx] = values[s] ?? NaN;
            ringSorted = nextSorted;
            submit();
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
            const retain = Math.min(count, keep - incomingLen);
            const drop = count - retain;

            const strict = !!host.options().strict;
            let badY = strict ? countRetainedNonFinite(retain, drop) : 0;
            for (let i = 0; i < len; i++) {
              if (!Number.isFinite(xs[i]!)) {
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
              if (strict) {
                for (let s = 0; s < width; s++) {
                  if (!Number.isFinite(columns[s]![i]!)) badY++;
                }
              }
            }
            if (badY > 0) {
              host.sink.report(
                __DEV__
                  ? {
                      code: "AX103",
                      severity: "warning",
                      field: "series",
                      count: badY,
                      message: `${badY} values are NaN or infinite and are drawn as gaps.`,
                    }
                  : { code: "AX103", severity: "warning", field: "series", count: badY },
              );
              return;
            }

            // Allocation-free ordered fast check over the final keep-window.
            let ordered = retain === 0 || ringSorted;
            if (ordered && retain > 0) {
              const lastOld = ringX[(head + count - 1) % keep]!;
              if (!(xs[incomingStart]! > lastOld)) ordered = false;
            }
            if (ordered) {
              for (let i = incomingStart + 1; i < len; i++) {
                if (!(xs[i]! > xs[i - 1]!)) {
                  ordered = false;
                  break;
                }
              }
            }
            if (!ordered) {
              const dup = checkShuffledDuplicates(retain, drop, xs, incomingStart, incomingLen);
              if (dup !== null) {
                reportDuplicateX(incomingStart, dup);
                return;
              }
            }

            for (let i = incomingStart; i < len; i++) {
              const idx = count < keep ? (head + count) % keep : head;
              if (count < keep) count++;
              else head = (head + 1) % keep;
              ringX[idx] = xs[i]!;
              for (let s = 0; s < width; s++) ringYs[s]![idx] = columns[s]![i]!;
            }
            ringSorted = ordered;
            submit();
          },
          length: () => count,
        },
      };
    },
  };
}
