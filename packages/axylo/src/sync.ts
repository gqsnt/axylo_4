/**
 * Linked focus, hover, zoom/view, and crossfilter selection across mounted `axylo/shell` charts (`axylo/sync`).
 *
 * Focus & hover: by default (`mode: 'key'`), a member's `'focus'` or `'hover'` event resolves its datum key via
 * `keyOf` and maps it onto each peer via `resolveKey` (preserving `seriesIndex` when present), so heterogeneous
 * drivers (`line`, `area`, `bar`, `geo`) stay aligned even with different index layouts. Legacy or custom drivers
 * without `keyOf`/`resolveKey` fall back gracefully to ordinal indices when readable. Setting `mode: 'index'`
 * forces ordinal index linking. Peers announce and repaint their focus without taking DOM focus.
 *
 * Domain & view: when `domain` is on (the default), both `zoom` capability changes and v2 `'view'` events propagate
 * across peers via `viewFast` or `zoom.setDomain` / `zoom.reset`.
 *
 * Crossfilter selection bus: `select()`, `selected()`, and `onSelect()` share active `SyncKey` sets across the
 * group; when `selection` is on (the default), a member's `'select'` event toggles/sets that point's key in the bus.
 *
 * One propagation per gesture: a reentrancy guard drops peer events raised during propagation, preventing feedback
 * loops. Nothing runs at import time.
 */
import type { KeyboardReading, ShellChartBase, SyncKey } from './shell/contracts.js';
import { hoverDetail, internalsOf, type MountInternals } from './shell/runtime.js';
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from './theme/feel-css.js';
import { onZoomDomain, type ZoomCapability } from './features/zoom.js';

export type { SyncKey };

export interface SyncOptions {
  /** Link reading focus (default true). */
  readonly focus?: boolean;
  /** Link the x domain of members via zoom capability or `'view'` events (default true). */
  readonly domain?: boolean;
  /** Focus/hover coordination mode: `'key'` (default, uses `keyOf`/`resolveKey`) or `'index'`. */
  readonly mode?: 'key' | 'index';
  /** Link pointer `'hover'` events across peers (default true). */
  readonly hover?: boolean;
  /** Coordinate `'select'` events into the shared crossfilter selection bus (default true). */
  readonly selection?: boolean;
}

/** Any mounted chart handle; a chart mounted with `zoom` also takes part in domain sync. */
export type SyncMember = ShellChartBase<never, unknown> | ShellChartBase<unknown, unknown>;

export interface SyncGroup {
  /** Adds a chart (idempotent); returns a function that removes it again. */
  add(chart: SyncMember): () => void;
  remove(chart: SyncMember): void;
  has(chart: SyncMember): boolean;
  readonly size: number;
  /** Sets the active selection keys (or `null` to clear) and notifies `onSelect` listeners. */
  select(keys: Iterable<SyncKey> | null): void;
  /** Returns the active selection keys, or `null` when cleared. */
  selected(): ReadonlySet<SyncKey> | null;
  /** Subscribes to selection bus updates; returns an unsubscribe function. */
  onSelect(listener: (keys: ReadonlySet<SyncKey> | null) => void): () => void;
  /** Removes every member, clears selection subscribers, and ignores later `add` calls. */
  destroy(): void;
}

const zoomOf = (chart: object): ZoomCapability | null => {
  const z = (chart as { readonly zoom?: Partial<ZoomCapability> }).zoom;
  return z && typeof z.setDomain === 'function' && typeof z.reset === 'function' && typeof z.domain === 'function'
    ? (z as ZoomCapability)
    : null;
};

const isDomain = (d: unknown): d is readonly [number, number] =>
  Array.isArray(d) && d.length === 2 && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0];

const indexOf = (detail: unknown): number => {
  if (detail == null) return -1;
  if (typeof detail === 'number') return detail;
  const idx = (detail as Partial<KeyboardReading<unknown>>).index;
  return typeof idx === 'number' ? idx : -1;
};

const seriesOf = (detail: unknown): number | undefined => {
  if (!detail || typeof detail !== 'object') return undefined;
  const d = detail as { readonly seriesIndex?: unknown; readonly point?: { readonly seriesIndex?: unknown }; readonly reading?: { readonly point?: { readonly seriesIndex?: unknown } } };
  const s = d.reading?.point?.seriesIndex ?? d.point?.seriesIndex ?? d.seriesIndex;
  return typeof s === 'number' ? s : undefined;
};

export function createSyncGroup(options: SyncOptions = {}): SyncGroup {
  const members = new Map<object, () => void>();
  const selectListeners = new Set<(keys: ReadonlySet<SyncKey> | null) => void>();
  const keyed = options.mode !== 'index';
  let activeSelection: Set<SyncKey> | null = null;
  let busy = false;
  let gone = false;

  const each = (from: object, run: (peer: object) => void): void => {
    if (busy) return;
    busy = true;
    try {
      for (const peer of [...members.keys()]) if (peer !== from && members.has(peer)) run(peer);
    } finally {
      busy = false;
    }
  };

  const applySelection = (keys: Iterable<SyncKey> | null): void => {
    if (gone) return;
    if (keys === null) {
      activeSelection = null;
    } else {
      const next = new Set<SyncKey>(keys);
      activeSelection = next.size ? next : null;
    }
    const prevBusy = busy;
    busy = true;
    try {
      for (const listener of [...selectListeners]) listener(activeSelection);
    } finally {
      busy = prevBusy;
    }
  };

  // A peer driven by another chart repaints its reading but stays silent, so a screen reader hears the source only.
  const quietly = (peerInner: MountInternals, run: () => void): void => {
    const live = peerInner.element.querySelector?.('[aria-live]') ?? null;
    const was = live?.getAttribute('aria-live') ?? null;
    if (live) live.setAttribute('aria-live', 'off');
    try {
      run();
    } finally {
      // Restored after the mutation is queued, so the peer's own later readings are announced again.
      if (live && was !== null) setTimeout(() => live.setAttribute('aria-live', was), 0);
    }
  };

  const propagateReading = (chart: object, srcInner: MountInternals | null, detail: unknown, isHover: boolean): void => {
    const apply = (peerInner: MountInternals, idx: number): void => {
      // Peers get the same datum-snapped payload a local hover emits, so their crosshairs follow the datum.
      if (isHover) {
        // A peer mounted without features still paints the hover mark, so it needs the feel sheet too.
        if (idx >= 0) adoptFeelCss(feelRoot(peerInner.element), AXYLO_FEEL_READOUT_CSS);
        peerInner.hover(idx, hoverDetail(peerInner, idx));
      }
      else quietly(peerInner, () => peerInner.point(idx));
    };
    const index = indexOf(detail);
    if (index < 0) {
      each(chart, (peer) => { const p = internalsOf(peer); if (p) apply(p, -1); });
      return;
    }
    const seriesIndex = seriesOf(detail);
    const key = keyed && srcInner ? srcInner.keyOf(index) : null;
    each(chart, (peer) => {
      const peerInner = internalsOf(peer);
      if (!peerInner) return;
      if (keyed && key !== null) {
        const peerIdx = peerInner.resolveKey(key, seriesIndex);
        if (peerIdx >= 0) {
          apply(peerInner, peerIdx);
        } else if (!peerInner.hasKeys && peerInner.readable(index)) {
          // Peer is a legacy/custom driver without keyOf/resolveKey: fall back gracefully to ordinal index.
          apply(peerInner, index);
        } else if (isHover) {
          // A key this peer lacks must not leave the previous datum highlighted there.
          peerInner.hover(-1);
        }
      } else if (peerInner.readable(index)) {
        apply(peerInner, index);
      }
    });
  };

  const propagateDomain = (chart: object, domain: readonly [number, number] | null): void => {
    each(chart, (peer) => {
      const z = zoomOf(peer);
      if (z) domain ? z.setDomain(domain) : z.reset();
      else if (domain) internalsOf(peer)?.host.viewFast?.(domain);
    });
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
        const inner = internalsOf(chart);
        if (options.focus !== false) {
          offs.push(chart.on('focus', (detail) => propagateReading(chart, inner, detail, false)));
        }
        if (options.hover !== false) {
          offs.push(chart.on('hover', (detail) => propagateReading(chart, inner, detail, true)));
        }
        if (options.domain !== false) {
          const zoom = zoomOf(chart);
          if (inner) {
            offs.push(chart.on('view', (detail) => {
              if (detail === null) propagateDomain(chart, null);
              else if (isDomain(detail)) propagateDomain(chart, detail);
            }));
          } else if (zoom) {
            // Mock/custom zoom host without MountInternals: fall back to zoom capability listener.
            offs.push(onZoomDomain(zoom, (domain) => propagateDomain(chart, domain)));
          }
        }
        if (options.selection !== false) {
          offs.push(chart.on('select', (detail) => {
            if (busy || gone) return;
            if (detail == null) {
              applySelection(null);
              return;
            }
            const index = indexOf(detail);
            const key = index >= 0 && inner ? inner.keyOf(index) : null;
            if (key === null) return;
            if (activeSelection?.size === 1 && activeSelection.has(key)) applySelection(null);
            else applySelection([key]);
          }));
        }
        // A destroyed mount leaves the group by itself, so a dead peer is never driven or retained.
        if (inner) offs.push(inner.onDestroy(() => remove(chart)));
        members.set(chart, () => { for (const off of offs) off(); });
      }
      return () => remove(chart);
    },
    remove,
    has: (chart) => members.has(chart),
    get size() { return members.size; },
    select: applySelection,
    selected: () => activeSelection,
    onSelect(listener) {
      if (gone) return () => {};
      selectListeners.add(listener);
      return () => { selectListeners.delete(listener); };
    },
    destroy() {
      gone = true;
      activeSelection = null;
      selectListeners.clear();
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
