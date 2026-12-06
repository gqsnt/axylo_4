// axylo/features/stream: contiguous views of a mirrored circular buffer.
import type { FeaturePlugin, ShellHost } from "../shell/contracts.js";
import { mountOf } from "../shell/runtime.js";
import { report } from "../charts/basic-core.js";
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

class Extrema {
  private slots = new Int32Array(0);
  private head = 0;
  private size = 0;

  constructor(
    private readonly keep: number,
    private readonly min: boolean,
  ) {}

  append(y: Float64Array, head: number, retained: number, end: number, ringSize: number): number {
    let { slots, size } = this,
      first = this.head;
    // The old window and incoming batch occupy disjoint physical slots.
    // Only candidates in the retained prefix can influence this commit.
    const start = head + retained;
    if (!retained) size = 0;
    while (size) {
      const slot = slots[first]!;
      if ((slot < head ? slot + ringSize : slot) < start) break;
      if (++first === slots.length) first = 0;
      size--;
    }
    for (let i = start; i < end; i++) {
      const value = y[i]!;
      if (!Number.isFinite(value)) continue;
      while (size) {
        let back = first + size - 1;
        if (back >= slots.length) back -= slots.length;
        const last = y[slots[back]!]!;
        // A newer equal value outlives the older one. Order signed zeros as Math.min/Math.max do.
        if (last === 0 && value === 0) {
          if (this.min ? 1 / last < 1 / value : 1 / last > 1 / value) break;
        } else if (this.min ? last < value : last > value) break;
        size--;
      }
      if (size === slots.length) {
        const bigger = new Int32Array(Math.min(this.keep, slots.length * 2 || 8));
        bigger.set(slots.subarray(first));
        bigger.set(slots.subarray(0, first), slots.length - first);
        this.slots = slots = bigger;
        first = 0;
      }
      let tail = first + size++;
      if (tail >= slots.length) tail -= slots.length;
      slots[tail] = i >= ringSize ? i - ringSize : i;
    }
    this.head = first;
    this.size = size;
    return size ? y[slots[first]!]! : this.min ? Infinity : -Infinity;
  }
}

const CHUNK = 32;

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
  frame: NonNullable<LineState["spec"]>,
  delta: LineStreamDelta,
  appended: number,
): boolean {
  const {
    plot,
    colors,
    yDomain: [y0, y1],
  } = state;
  const {
    series: parent,
    xGroup,
    xDomain: [x0, x1],
  } = frame;
  const n = delta.count;
  // Bucketed windows need the canonical envelope and its Retina stroke width.
  // Translated chunks are always sparse, even at the encoder's minimum DPR of one.
  if (!plot || !colors.length || state.options.xDomain || appended >= n || n > 2 * plot.width)
    return false;
  const span = x1 - x0;
  const kx = plot.width / span;
  const ky = plot.height / (y1 - y0);
  if (!(kx > 0 && ky > 0 && Number.isFinite(kx + ky))) return false;

  const groups = (chunkGroups ??= new WeakMap());
  const first = parent.children[0];
  let chunks = first && groups.get(first);
  // A dash pattern must continue across chunk boundaries. Keep a single canonical path for it.
  if (!chunks && state.options.data.series.some((s) => s.dash)) return false;
  const previousKx = chunks?.kx ?? plot.width / (state.xDomain[1] - state.xDomain[0]);
  const drift = Math.abs(kx - previousKx);
  // The absolute tolerance for tiny slopes must still keep visible coordinates within rounding error.
  if (
    drift > 1e-9 * Math.max(1, previousKx) ||
    drift * span > 0.04 ||
    (chunks && x0 < chunks.lastMin)
  )
    return false;
  const node = (tag: "g" | "path") =>
    parent.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
  let start = n - appended;
  let shift = chunks ? (chunks.origin - x0) * chunks.kx : 0;
  if (!chunks || Math.abs(shift) > 1e5) {
    // Reuse the canonical marks as the first chunks when entering translated mode.
    const paths = chunks ? [] : Array.from(parent.children);
    while (parent.lastElementChild) parent.lastElementChild.remove();
    const tails = colors.map((_, s): Tail => {
      const group = node("g");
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
        let path = tail.spare;
        if (path) tail.spare = undefined;
        else {
          const old = tail.path;
          if (old?.localName === "path" && !old.parentNode) {
            path = old;
            path.removeAttribute("data-series");
          } else {
            path = node("path");
            path.setAttribute("class", "axylo-line");
            path.setAttribute("fill", "none");
            path.setAttribute("stroke", colors[s]!);
          }
          path.setAttribute("stroke-width", "2");
          path.setAttribute("stroke-linejoin", "round");
          path.setAttribute("stroke-linecap", "round");
        }
        tail.path = path;
        path.setAttribute("d", d);
        tail.group.insertBefore(path, null);
      } else if (d !== tail.d) tail.path!.setAttribute("d", d);
      tail.d = d;
      tail.point = point;
    }
    chunks.used += end - i;
    if (chunks.used === CHUNK) ends.push(xArr[end - 1]!);
    i = end;
  }
  // On the default tick lattice a one-tick rollover can reuse the outgoing label.
  // The axis writer still projects, clamps and culls every label for this frame.
  const before = state.spec!.x.ticks;
  const after = frame.x.ticks;
  if (
    !state.options.xAxis?.ticks &&
    !frame.x.label &&
    before.length > 1 &&
    before.length === after.length &&
    before[1] === after[0] &&
    before.length === xGroup.children.length
  ) {
    const expired = xGroup.children[0]!;
    expired.remove();
    xGroup.insertBefore(expired, null);
  }
  chunks.lastMin = x0;
  return true;
}

// Development only, and kept off the stream's closure so production holds no slot for it: the options whose
// rows were last compared with the window, the options the stream wrote itself (its fallback updates, which
// are the window by construction), and whether this chart was already told.
interface Replaced {
  judged?: LineOptions;
  told?: boolean;
  readonly own: WeakSet<object>;
}
let replaced: WeakMap<object, Replaced> | undefined;
const replacedFor = (host: object): Replaced => {
  let seen = (replaced ??= new WeakMap()).get(host);
  if (!seen) replaced.set(host, (seen = { own: new WeakSet() }));
  return seen;
};

export function stream(
  opts: StreamOptions = {},
): FeaturePlugin<ShellHost<LineOptions, LinePoint, LineStreamDelta>, StreamCapability, "stream"> {
  return {
    id: "stream",
    setup(host) {
      let mount = mountOf(host.chart);
      if (mount?.host !== (host as unknown)) mount = null;
      let svg = mount?.svg;
      // A replacement patchFast may keep or mutate the delta. Only the native
      // receiver recorded by line.prepare can borrow the stream's backing store.
      const receiver = (mount?.state() as LineState | undefined)?.streamPatch;
      const borrow = !!receiver && receiver === mount?.driver.patchFast;
      const submitDelta = host.submit.bind(host);
      if (opts.keep !== undefined && (!Number.isInteger(opts.keep) || opts.keep < 2))
        report(
          host.sink,
          { code: "AX199", severity: "error", field: "keep" },
          __DEV__ ? `stream keep must be an integer >= 2; received ${String(opts.keep)}.` : "",
        );
      // One expression for both cases: an integer >= 2 is its own floor, and undefined is not finite.
      const keep = Number.isFinite(opts.keep) ? Math.max(2, Math.floor(opts.keep!)) : 600;

      let width = host.options().data.series.length;
      if (opts.series !== undefined) {
        if (!Number.isInteger(opts.series) || opts.series < 0) {
          report(
            host.sink,
            { code: "AX199", severity: "error", field: "series" },
            __DEV__
              ? `stream series must be a non-negative integer; received ${String(opts.series)}.`
              : "",
          );
        } else {
          width = opts.series;
        }
      }

      // A full batch fits beyond the current window. Mirroring the first keep slots
      // makes every wrapped window contiguous within the same three-window allocation.
      const size = 2 * keep;
      let ringX = new Float64Array(0);
      let ringYs = Array<Float64Array>(width).fill(ringX);
      let scratchX = ringX;
      const lows = ringYs.map(() => new Extrema(keep, true));
      const highs = ringYs.map(() => new Extrema(keep, false));
      let head = 0;
      let count = 0;
      let gaps = 0;
      let inversions = 0;
      let pinned = false;

      const reserve = (needed: number): void => {
        let capacity = ringX.length;
        if (needed > capacity) {
          // Before eviction all live rows are a contiguous prefix. Only the sliding window needs a mirror.
          capacity = Math.max(needed, capacity * 2 || 8);
          if (capacity >= keep) capacity = size + keep;
        } else if (!pinned) return;

        // A queued or reentrant submit can outlive the next chart commit.
        const copy = (src: Float64Array) => {
          const dst = new Float64Array(capacity);
          dst.set(src);
          return dst;
        };
        const nextYs = ringYs.map(copy);
        ringX = copy(ringX);
        ringYs = nextYs;
        pinned = false;
      };
      let gone = false;
      let active = false;
      let pending: (() => void)[] | undefined;
      let last: LineStreamDelta | undefined;
      let replacement: LineOptions | undefined;

      const retainedGaps = (drop: number): number => {
        if (drop === count) return 0;
        let bad = gaps;
        if (bad && drop) {
          for (const ring of ringYs) {
            for (let i = 0; i < drop; i++) {
              if (!Number.isFinite(ring[head + i]!)) bad--;
            }
          }
        }
        return bad;
      };

      // Validate the final window before writing through a borrowed buffer.
      const commit = (
        xs: number | Float64Array,
        columns: readonly (number | Float64Array)[],
        index: number,
        strict: boolean,
        missing: number,
      ): void => {
        const single = typeof xs === "number";
        const length = single ? 1 : xs.length;
        const retain = Math.min(count, keep - length);
        const drop = count - retain;
        const nextCount = retain + length;
        const bad = retainedGaps(drop) + missing;
        if (strict && bad) {
          report(
            host.sink,
            { code: "AX103", severity: "warning", field: "series", count: bad },
            __DEV__ ? `${bad} values are NaN or infinite and are drawn as gaps.` : "",
          );
          return;
        }
        let nextInversions = retain ? inversions : 0;
        for (let i = head; nextInversions && i < head + drop; i++)
          if (ringX[i]! >= ringX[i + 1]!) nextInversions--;
        if (retain && ringX[head + count - 1]! >= (single ? xs : xs[0]!)) nextInversions++;
        if (!single) for (let i = 1; i < length; i++) if (xs[i - 1]! >= xs[i]!) nextInversions++;
        if (nextInversions) {
          if (scratchX.length < nextCount)
            scratchX = new Float64Array(Math.min(keep, Math.max(nextCount, scratchX.length * 2)));
          const sorted = scratchX.subarray(0, nextCount);
          sorted.set(ringX.subarray(head + drop, head + count));
          if (single) sorted[retain] = xs;
          else sorted.set(xs, retain);
          sorted.sort();
          for (let i = 1; i < nextCount; i++) {
            if (sorted[i] !== sorted[i - 1]) continue;
            report(
              host.sink,
              { code: "AX108", severity: "error", field: "x", index },
              __DEV__
                ? `x holds the value ${sorted[i]} twice; a line cannot pass through both.`
                : "",
            );
            return;
          }
        }
        // The window is the stream's own: it starts empty and never reads options.data, so rows the chart was
        // mounted with or given through update() leave it on this append, and nothing else says so. Rows that
        // end where the window ends are the stream's own, handed back by a zoom or brush fallback update.
        // Said once per chart, like the stylesheet hint: a page that swaps data on purpose is not told again.
        if (__DEV__) {
          const seen = replacedFor(host);
          const shown = host.options();
          if (!seen.told && shown !== seen.judged && !seen.own.has(shown)) {
            seen.judged = shown;
            const given = shown.data?.x;
            const rows = given?.length ?? 0;
            const end = rows ? +given[rows - 1]! : NaN;
            if (
              rows &&
              !(count && ringX[head + count - 1] === end) &&
              !(single ? xs === end : xs.includes(end))
            ) {
              seen.told = true;
              report(
                host.sink,
                { code: "AX199", severity: "hint", field: "data", count: rows },
                `stream() keeps its own window, which ${count ? "does not hold" : "starts empty, without"} the ${rows} rows this chart was given: this append replaces them. Pass them to stream.appendBatch() first to keep them.`,
              );
              if (gone) return;
            }
          }
        }
        reserve(nextCount);
        head += drop;
        if (head >= size) head -= size;
        count = nextCount;
        gaps = bad;
        inversions = nextInversions;
        const start = head + retain,
          stop = head + count;
        const wrapped = Math.max(start, size);
        const write = (target: Float64Array, source: number | Float64Array) => {
          if (ArrayBuffer.isView(source)) {
            target.set(source, start);
            // The contiguous window may extend into the mirror. Expiry reads its primary slots.
            if (stop > wrapped) target.copyWithin(wrapped - size, wrapped, stop);
          } else {
            target[start] = source;
            if (start >= size) target[start - size] = source;
          }
        };
        write(ringX, xs);
        for (let s = 0; s < width; s++) write(ringYs[s]!, columns[s]!);
        submit(length);
      };

      // A bigint y from an untyped caller is a gap like any other non-number, but neither unary plus nor a
      // Float64Array store accepts one: both throw out of the caller's tick handler. Read it as NaN first.
      const gapBig = (value: number): number => (typeof value === "bigint" ? NaN : value);

      const finiteX = (value: number, index: number): boolean => {
        if (Number.isFinite(value)) return true;
        report(
          host.sink,
          { code: "AX103", severity: "error", field: "x", index },
          __DEV__ ? `x[${index}] is not a finite number; x positions cannot have gaps.` : "",
        );
        return false;
      };

      const submit = (appended: number): void => {
        const deferred = active || inLineCallback(host.sink);
        const stop = head + count;
        // A host outside the owning shell can hold or mutate its delta.
        const span = (src: Float64Array) =>
          borrow ? src.subarray(head, stop) : src.slice(head, stop);
        const x = span(ringX);
        pinned = borrow;

        // A shuffled commit already sorted its exact window to check for duplicate x values.
        const sortedX = inversions ? scratchX : x;
        let ymin = Infinity;
        let ymax = -Infinity;
        const series = ringYs.map((src, s) => {
          ymin = Math.min(ymin, lows[s]!.append(src, head, count - appended, stop, size));
          ymax = Math.max(ymax, highs[s]!.append(src, head, count - appended, stop, size));
          return span(src);
        });

        const delta: LineStreamDelta = {
          x,
          series,
          count,
          xMin: sortedX[0]!,
          xMax: sortedX[count - 1]!,
          yMin: ymin,
          yMax: ymax,
        };
        const ordered = inversions ? 0 : appended;
        if (deferred || pending?.length) {
          const queue = (pending ??= []);
          const bad = gaps;
          queue.push(() => send(delta, ordered, bad));
          if (!active) {
            if (!deferred) flush();
            // Shell-driven callbacks have no outer stream submit to resume this queue.
            else if (queue.length === 1) queueMicrotask(flush);
          }
          return;
        }
        active = true;
        try {
          send(delta, ordered, gaps);
        } finally {
          active = false;
          if (pending?.length) flush();
        }
      };

      const flush = (): void => {
        if (active || !pending?.length) return;
        active = true;
        try {
          while (pending?.length) pending.shift()!();
        } finally {
          active = false;
        }
      };

      const send = (delta: LineStreamDelta, appended: number, bad: number): void => {
        const predecessor = last;
        const previousOptions = replacement;
        last = delta;
        replacement = undefined;
        let rebuilt = false;
        let synchronous = true;
        if (svg && appended) {
          brandStreamDelta(delta, {
            svg,
            gaps: bad,
            paint: (state, frame) =>
              synchronous &&
              !!predecessor &&
              (state.delta === predecessor ||
                (state.delta === undefined && state.options === previousOptions)) &&
              paintChunks(state, frame, delta, appended),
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
            if (__DEV__) replacedFor(host).own.add(next);
            return next;
          });
        } finally {
          synchronous = false;
          if (svg && delta.x.buffer === ringX.buffer) {
            const live = (mount?.state() as LineState | undefined)?.x;
            if (live === delta.x || (rebuilt && (live as Float64Array)?.buffer !== ringX.buffer))
              pinned = false;
          }
        }
      };

      return {
        capability: {
          append(xv, ...values) {
            if (gone) return;
            const options = host.options();
            if (!options || !finiteX(xv, 0)) return;
            const strict = !!options.strict;
            let bad = 0;
            for (let s = 0; s < width; s++) {
              const value = (values[s] = gapBig(values[s] ?? NaN));
              if (!Number.isFinite(strict ? value : +value)) bad++;
            }
            if (!gone) commit(xv, values, 0, strict, bad);
          },
          appendBatch(xs, columns) {
            if (gone) return;
            const len = xs.length;
            if (gone || !len) return;
            if (columns.length !== width) {
              report(
                host.sink,
                { code: "AX100", severity: "error", field: "series", count: columns.length },
                __DEV__ ? `Expected ${width} series columns but received ${columns.length}.` : "",
              );
              return;
            }
            for (let s = 0; s < width; s++) {
              const col = columns[s];
              if (!col || col.length !== len) {
                const colLen = col ? col.length : 0;
                report(
                  host.sink,
                  { code: "AX100", severity: "error", field: `series[${s}].values`, count: colLen },
                  __DEV__ ? `x has ${len} values but series[${s}] has ${colLen}.` : "",
                );
                return;
              }
            }

            const options = host.options();
            if (gone || !options) return;
            const incomingStart = len > keep ? len - keep : 0;
            const incomingLen = len - incomingStart;
            // ArrayLike can expose getters or alias borrowed columns. Validate the values we will commit.
            const batchX = new Float64Array(incomingLen);
            const batchYs = ringYs.map(() => new Float64Array(incomingLen));
            const strict = !!options.strict;
            let badY = 0;
            for (let i = 0; i < len; i++) {
              const xv = xs[i]!;
              if (!finiteX(xv, i)) return;
              const at = i - incomingStart;
              if (at >= 0) batchX[at] = xv;
              if (at >= 0 || strict)
                for (let s = 0; s < width; s++) {
                  const y = gapBig(columns[s]![i]!);
                  if (at >= 0) batchYs[s]![at] = y;
                  if (!Number.isFinite(strict ? y : batchYs[s]![at])) badY++;
                }
            }
            if (!gone) commit(batchX, batchYs, incomingStart, strict, badY);
          },
          length: () => count,
        },
        cleanup() {
          gone = true;
          count = 0;
          ringX = scratchX = new Float64Array(0);
          ringYs.length = lows.length = highs.length = 0;
          mount = null;
          pending = last = replacement = svg = undefined;
          if (__DEV__) replaced?.delete(host);
        },
      };
    },
  };
}
