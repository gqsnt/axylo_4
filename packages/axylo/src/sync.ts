/**
 * Linked focus and zoom across mounted `axylo/shell` charts (`axylo/sync`).
 *
 * Focus: a member's `'focus'` event carries its `KeyboardReading` (or null). Every other member moves its own
 * reading focus to the same reading index: the index is the shared key because the built-in drivers number
 * their points in data order, so aligned dashboards (same rows, different views) line up. A peer without that
 * index (its table has fewer rows) keeps its current focus; a cleared focus (null) clears the peers. Peers
 * announce and repaint their focus but never take DOM focus, so keyboard users stay on the chart they drive.
 *
 * Domain: when `domain` is on (the default) and a member was mounted with the `zoom` feature, a domain it
 * applies (wheel, pan, `setDomain`, `reset`) is set on every other member with `zoom`; a reset resets them.
 *
 * One propagation per gesture: a reentrancy guard drops the events the peers raise while being updated, so
 * there is no feedback loop. Nothing runs at import time.
 */
import type { KeyboardReading, ShellChartBase } from './shell/contracts.js';
import { internalsOf } from './shell/runtime.js';
import { onZoomDomain, type ZoomCapability } from './features/zoom.js';

export interface SyncOptions {
  /** Link reading focus (default true). */
  readonly focus?: boolean;
  /** Link the x domain of members with the zoom feature (default true). */
  readonly domain?: boolean;
}

/** Any mounted chart handle; a chart mounted with `zoom` also takes part in domain sync. */
export type SyncMember = ShellChartBase<never, unknown> | ShellChartBase<unknown, unknown>;

export interface SyncGroup {
  /** Adds a chart (idempotent); returns a function that removes it again. */
  add(chart: SyncMember): () => void;
  remove(chart: SyncMember): void;
  has(chart: SyncMember): boolean;
  readonly size: number;
  /** Removes every member and ignores later `add` calls. */
  destroy(): void;
}

const zoomOf = (chart: object): ZoomCapability | null => {
  const z = (chart as { readonly zoom?: Partial<ZoomCapability> }).zoom;
  return z && typeof z.setDomain === 'function' && typeof z.reset === 'function' && typeof z.domain === 'function' ? (z as ZoomCapability) : null;
};

export function createSyncGroup(options: SyncOptions = {}): SyncGroup {
  const members = new Map<object, () => void>();
  let busy = false, gone = false;
  const each = (from: object, run: (peer: object) => void): void => {
    if (busy) return;
    busy = true;
    try { for (const peer of [...members.keys()]) if (peer !== from && members.has(peer)) run(peer); } finally { busy = false; }
  };
  const remove = (chart: SyncMember): void => {
    const off = members.get(chart);
    if (!off) return;
    members.delete(chart);
    off();
  };
  return {
    add(chart) {
      if (gone) return () => {};
      if (!members.has(chart)) {
        const offs: (() => void)[] = [];
        if (options.focus !== false) {
          offs.push(chart.on('focus', (detail) => each(chart, (peer) => {
            const inner = internalsOf(peer);
            if (!inner) return;
            const index = detail ? (detail as KeyboardReading<unknown>).index : -1;
            if (index < 0 || inner.readable(index)) inner.point(index);
          })));
        }
        const zoom = options.domain !== false ? zoomOf(chart) : null;
        if (zoom) {
          offs.push(onZoomDomain(zoom, (domain) => each(chart, (peer) => {
            const z = zoomOf(peer);
            if (z) domain ? z.setDomain(domain) : z.reset();
          })));
        }
        // A destroyed mount leaves the group by itself, so a dead peer is never driven or retained.
        const inner = internalsOf(chart);
        if (inner) offs.push(inner.onDestroy(() => remove(chart)));
        members.set(chart, () => { for (const off of offs) off(); });
      }
      return () => remove(chart);
    },
    remove,
    has: (chart) => members.has(chart),
    get size() { return members.size; },
    destroy() {
      gone = true;
      for (const chart of [...members.keys()]) remove(chart as SyncMember);
    },
  };
}

/** Links the given charts in a new group. */
export function syncCharts(charts: readonly SyncMember[], options?: SyncOptions): SyncGroup {
  const group = createSyncGroup(options);
  for (const chart of charts) group.add(chart);
  return group;
}
