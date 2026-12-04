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
import { adoptReadoutCss } from "./theme/feel-css.js";
import {
  createSyncGroup as createGroup,
  syncCharts as linkCharts,
  type SyncGroup,
  type SyncMember,
  type SyncOptions,
} from "./features/sync-core.js";

export type { SyncGroup, SyncKey, SyncMember, SyncOptions } from "./features/sync-core.js";

export function createSyncGroup(options?: SyncOptions): SyncGroup {
  return createGroup(options, adoptReadoutCss);
}

/** Links the given charts in a new group. */
export function syncCharts(charts: readonly SyncMember[], options?: SyncOptions): SyncGroup {
  return linkCharts(charts, options, adoptReadoutCss);
}
