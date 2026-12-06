import type { KeyboardReading, ShellChartBase, SyncKey } from '../shell/contracts.js';
import { hoverDetail, internalsOf, retired, type MountInternals } from '../shell/runtime.js';
import { committedLineData } from './committed.js';
import { onZoomDomain, type ZoomCapability } from './zoom.js';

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

// Live regions muted until their queued restore; shared so two groups driving one peer cannot cross restores.
let muted: WeakSet<Element> | undefined;

export function createSyncGroup(
  options: SyncOptions = {},
  adoptCss?: (element: HTMLElement) => void,
): SyncGroup {
  const members = new Map<object, () => void>();
  const selectListeners = new Set<(keys: ReadonlySet<SyncKey> | null) => void>();
  const keyed = options.mode !== 'index';
  let activeSelection: Set<SyncKey> | null = null;
  let busy = false;
  let gone = false;
  // Followers this group moved with viewFast, so a reset only re-prepares a chart whose view it changed.
  const viewed = new WeakSet<object>();
  // The member whose pointer the peers currently show, so its leaving can take that hover back.
  let hovering: object | null = null;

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
    // One mute and one restore per task and region: a second move before the restore would otherwise read back
    // its own 'off' as the value to restore and leave the peer silent for good.
    if (live && !(muted ??= new WeakSet()).has(live)) {
      const was = live.getAttribute('aria-live')!;
      muted.add(live);
      live.setAttribute('aria-live', 'off');
      // Restored after the mutation is queued, so the peer's own later readings are announced again.
      setTimeout(() => { muted!.delete(live); live.setAttribute('aria-live', was); }, 0);
    }
    run();
  };

  const propagateReading = (chart: object, srcInner: MountInternals | null, detail: unknown, isHover: boolean): void => {
    const apply = (peerInner: MountInternals, idx: number): void => {
      // Peers get the same datum-snapped payload a local hover emits, so their crosshairs follow the datum.
      if (isHover) {
        // A peer mounted without features still paints the hover mark, so it needs the feel sheet too.
        if (idx >= 0) adoptCss?.(peerInner.element);
        peerInner.hover(idx, hoverDetail(peerInner, idx));
      }
      else quietly(peerInner, () => peerInner.point(idx));
    };
    const index = indexOf(detail);
    // Peer hovers raised by this propagation arrive while busy and are echoes, not a new source.
    if (isHover && !busy) hovering = index < 0 ? null : chart;
    const seriesIndex = index >= 0 ? seriesOf(detail) : undefined;
    const key = index >= 0 && keyed && srcInner ? srcInner.keyOf(index) : null;
    each(chart, (peer) => {
      const peerInner = internalsOf(peer);
      if (!peerInner) return;
      if (index < 0) {
        apply(peerInner, -1);
      } else if (key !== null) {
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
      } else if (isHover) {
        // Index mode too: a shorter peer must not keep the datum it showed for the source's previous index.
        peerInner.hover(-1);
      }
    });
  };

  const propagateDomain = (chart: object, domain: readonly [number, number] | null): void => {
    each(chart, (peer) => {
      const z = zoomOf(peer);
      if (z) return domain ? z.setDomain(domain) : z.reset();
      const host = internalsOf(peer)?.host;
      if (domain) {
        if (host?.viewFast?.(domain)) viewed.add(peer);
      } else if (viewed.delete(peer) && host) {
        // A follower without zoom() has no reset of its own: its options still hold the view it was mounted
        // with, so preparing them again restores it. Streamed columns live in the state, not in the options.
        const data = committedLineData(peer);
        (peer as ShellChartBase<unknown, unknown>).update({ ...(host.options() as object), ...(data && { data }) });
        host.emit?.('view', null);
      }
    });
  };

  const remove = (chart: SyncMember): void => {
    const off = members.get(chart);
    if (!off) return;
    // A chart that is destroyed or unlinked under the pointer never emits the hover that ends it, so the
    // crosshair it drew on every peer would stay until each peer was hovered itself.
    const followed = hovering && hovering !== chart;
    if (hovering === chart) {
      propagateReading(chart, null, -1, true);
      hovering = null;
    }
    members.delete(chart);
    off();
    // The other way round: an unlinked follower would keep a hover its source can no longer end. After off(),
    // so that this is not read as the follower's own pointer leaving and passed on to the group.
    if (followed) internalsOf(chart)?.hover(-1);
  };

  return {
    add(chart) {
      // A destroyed chart can never leave on its own (its destroy already ran), so it would stay a member for good.
      if (gone || retired(chart)) return () => {};
      let token = members.get(chart);
      if (!token) {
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
        members.set(chart, token = () => { for (const off of offs) off(); });
      }
      // Tied to this membership: a remover kept from before a remove() and re-add() must not unlink the new one.
      const held = token;
      return () => { if (members.get(chart) === held) remove(chart); };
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
      // First, while its peers are still members: they are unlinked next and could not be told afterwards.
      if (hovering) remove(hovering as SyncMember);
      for (const chart of [...members.keys()]) remove(chart as SyncMember);
    },
  };
}

/** Links the given charts in a new group. */
export function syncCharts(
  charts: readonly SyncMember[],
  options?: SyncOptions,
  adoptCss?: (element: HTMLElement) => void,
): SyncGroup {
  const group = createSyncGroup(options, adoptCss);
  for (const chart of charts) group.add(chart);
  return group;
}
