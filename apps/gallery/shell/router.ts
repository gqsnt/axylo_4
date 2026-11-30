// Deep-linkable URL state in the hash: `#/<showcase>/<page>?key=value&…`. The hash keeps the server dumb (one
// index.html) and needs no history API fallback under the strict CSP server.
import type { FilterState } from './kit.ts';

export interface Route {
  readonly showcase: string | null;
  readonly page: string | null;
  readonly filter: FilterState;
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const q = raw.indexOf('?');
  const parts = (q < 0 ? raw : raw.slice(0, q)).split('/').filter(Boolean).map(decodeURIComponent);
  const filter: Record<string, string> = {};
  if (q >= 0) for (const [k, v] of new URLSearchParams(raw.slice(q + 1))) if (v !== '') filter[k] = v;
  return { showcase: parts[0] ?? null, page: parts[1] ?? null, filter };
}

export function formatRoute(route: Route): string {
  if (!route.showcase) return '#/';
  const path = `#/${encodeURIComponent(route.showcase)}${route.page ? `/${encodeURIComponent(route.page)}` : ''}`;
  const keys = Object.keys(route.filter).sort();
  if (!keys.length) return path;
  const params = new URLSearchParams();
  for (const k of keys) params.set(k, route.filter[k]!);
  return `${path}?${params.toString()}`;
}

/** Replaces only the filter part of the current URL without adding a history entry per click. */
export function replaceFilter(route: Route, key: string, value: string | null): Route {
  const filter: Record<string, string> = { ...route.filter };
  if (value === null || value === '') delete filter[key];
  else filter[key] = value;
  const next = { ...route, filter };
  history.replaceState(null, '', formatRoute(next));
  return next;
}
