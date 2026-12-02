// Document-level services shared by every shell chart in one document. Kept in a WeakMap keyed by the
// Document so a detached document and its observers are collectable; each observer disconnects when its
// last subscriber leaves, so destroyed charts leave nothing listening.
import type { ThemeRoot, ThemeTokens } from './contracts.js';
import { attachDetachSentinel } from './dom.js';

/** A unit of frame work: every job's read runs before any job's write, so N charts cause one layout. */
export interface FrameJob {
  read(): void;
  write(): void;
  /** Called when this job's read or write throws; a failed read skips the write. Returns true when the job surfaced the error itself, so the hub does not report it again. */
  fail(error: unknown): boolean;
}

// Custom properties cannot be enumerated from computed style, so the shell reads a fixed token list.
// Mirrors the custom properties the shipped stylesheet defines; the stylesheet marker is only read in dev for the hint.
// Built on first read so a bare import stays 0 B.
let tokenNames: string[] | undefined;
const names = (): string[] => (tokenNames ??= [
  ...(__DEV__ ? ['--axylo-stylesheet'] : []),
  ...'background text muted axis grid reference focus backdrop font-family font-size font-weight line-height letter-spacing'.split(' ').map((n) => '--axylo-' + n),
  ...Array.from({ length: 8 }, (_, i) => '--axylo-series-' + (i + 1)),
]);

export interface SharedTheme extends ThemeRoot {
  subscribe(listener: () => void): () => void;
}

export interface DocumentServices {
  observeSize(target: Element, listener: (rect?: DOMRectReadOnly) => void): (() => void) | undefined;
  /** The shared theme for an element, or a shared cache and invalidation fan-out over a supplied root. */
  theme(root: Element | ThemeRoot): SharedTheme;
  /** Releases a mounted figure when it leaves the document. */
  watchDetach(target: Element, figure: HTMLElement, listener: () => void): (() => void) | undefined;
  /** `first` runs in this task's microtask; later work coalesces onto the next animation frame. */
  schedule(job: FrameJob, first: boolean): void;
  cancel(job: FrameJob): void;
  /** Live subscriber counts, for leak checks. */
  counts(): { size: number; theme: number; detach: number; pending: number };
}

const registry = new WeakMap<Document, DocumentServices>();
type SizeListener = (rect?: DOMRectReadOnly) => void;
const detachOptions = { childList: true, subtree: true };

export function addListener<K, L>(map: Map<K, L | Set<L>>, key: K, listener: L): void {
  const entry = map.get(key);
  if (entry instanceof Set) entry.add(listener);
  else if (entry === undefined) map.set(key, listener);
  else if (entry !== listener) map.set(key, new Set([entry, listener]));
}

/** Returns true when the last listener for this key leaves. */
export function removeListener<K, L>(map: Map<K, L | Set<L>>, key: K, listener: L): boolean {
  const entry = map.get(key);
  if (entry instanceof Set) {
    if (entry.delete(listener) && entry.size === 1) map.set(key, entry.values().next().value!);
    return false;
  }
  return entry === listener && map.delete(key);
}

export function servicesFor(doc: Document): DocumentServices {
  let services = registry.get(doc);
  if (!services) registry.set(doc, (services = create(doc)));
  return services;
}

function create(doc: Document): DocumentServices {
  const view = doc.defaultView;
  const sizeTargets = new Map<Element, SizeListener | Set<SizeListener>>();
  let resizeObserver: ResizeObserver | null = null;
  const themes = new Map<Element | ThemeRoot, SharedTheme>();
  let themeSubscribers = 0;
  let media: MediaQueryList | null = null;
  const onMedia = (): void => { for (const t of themes.values()) t.invalidate(); };

  // First frames run in the creating task's microtask; later work waits for a frame.
  // Kept apart so a new chart's first frame never steals or orphans a queued frame.
  const firsts = new Set<FrameJob>();
  const laters = new Set<FrameJob>();

  let firstQueued = false;
  let frame: number | ReturnType<typeof setTimeout> | null = null;
  const run = (set: Set<FrameJob>): void => {
    const jobs = [...set];
    set.clear();
    // A failing chart must not stop the others' reads or writes.
    // Failures are handled after the read pass so a failed chart's cleanup cannot write between sibling reads.
    let failed: Map<FrameJob, unknown> | undefined;
    for (const job of jobs) try { job.read(); } catch (error) { (failed ??= new Map()).set(job, error); }
    if (failed) for (const [job, error] of failed) fail(job, error);
    for (const job of jobs) if (!failed?.has(job)) try { job.write(); } catch (error) { fail(job, error); }
  };
  const fail = (job: FrameJob, error: unknown): void => {
    try { if (job.fail(error)) return; } catch (inner) { report(inner); }
    report(error);
  };
  let sentinelCount = 0;
  const detaches = new Set<{ target: Element; figure: Element; seen: boolean; mounted: boolean; listener: () => void }>();
  let detachObserver: MutationObserver | null = null;
  let watchedRoots: WeakSet<Node> | undefined;
  let probe: ReturnType<typeof setTimeout> | 0 = 0;
  const stopDetach = (): void => {
    if (detaches.size) return;
    clearTimeout(probe);
    probe = 0;
    detachObserver?.disconnect();
    detachObserver = null;
    watchedRoots = undefined;
  };
  // Shadow-root observers can only be added once a target is connected, so watch its enclosing roots then.
  const watchRoots = (target: Element): void => {
    for (let root = target.getRootNode?.() as Node | undefined; root && 'host' in root; root = (root as ShadowRoot).host.getRootNode()) {
      if (watchedRoots?.has(root)) continue;
      detachObserver?.observe(root, detachOptions);
      (watchedRoots ??= new WeakSet()).add(root);
    }
  };
  // Insertion into an already-connected shadow tree reaches no document record, so unresolved targets are polled.
  const checkUnseen = (): void => {
    probe = 0;
    let pending = false;
    for (const r of detaches) {
      if (r.seen) continue;
      if (r.target.isConnected) { r.seen = true; watchRoots(r.target); } else pending = true;
    }
    if (pending && detachObserver) probe = setTimeout(checkUnseen, 100);
  };
  const flushFirst = (): void => { firstQueued = false; run(firsts); };
  const flushLater = (): void => { frame = null; run(laters); };
  const cancelFrame = (): void => {
    if (frame === null) return;
    if (view?.requestAnimationFrame) view.cancelAnimationFrame?.(frame as number); else clearTimeout(frame);
    frame = null;
  };
  const report = (error: unknown): void => { queueMicrotask(() => { throw error; }); };

  return {
    observeSize(target, listener) {
      const Observer = view?.ResizeObserver;
      if (!Observer) return;
      if (!sizeTargets.has(target)) {
        // Record the target only once observe() succeeded, and drop an observer nobody else holds.
        const observer = (resizeObserver ??= new Observer((entries) => {
          // A chart observing both the stage and host samples the same client box for either entry.
          const notified = new Set<SizeListener>();
          const notify = (l: SizeListener, rect: DOMRectReadOnly): void => {
            if (notified.has(l)) return;
            notified.add(l);
            try { l(rect); } catch (error) { report(error); }
          };
          for (const { target, contentRect } of entries) {
            const entry = sizeTargets.get(target);
            if (typeof entry === 'function') notify(entry, contentRect);
            else if (entry) for (const l of [...entry]) notify(l, contentRect);
          }
        }));
        try { observer.observe(target); } catch (error) {
          if (!sizeTargets.size) { resizeObserver = null; observer.disconnect(); }
          throw error;
        }
      }
      addListener(sizeTargets, target, listener);
      return () => {
        if (!removeListener(sizeTargets, target, listener)) return;
        resizeObserver?.unobserve(target);
        if (!sizeTargets.size) { resizeObserver?.disconnect(); resizeObserver = null; }
      };
    },
    watchDetach(target, figure, listener) {
      const clearSentinel = attachDetachSentinel(doc, figure, listener);
      if (clearSentinel) {
        sentinelCount++;
        return () => { if (clearSentinel()) sentinelCount--; };
      }

      const Observer = view?.MutationObserver ?? globalThis.MutationObserver;
      if (!Observer) return;
      const record = { target, figure, seen: !!target.isConnected, mounted: false, listener };
      if (!detachObserver) {
        const observer = new Observer((records) => {
          // A figure appended and replaced before delivery is never seen connected, so its removal record counts too.
          const removed = new Set<Node>();
          for (const m of records ?? []) for (const n of m.removedNodes) removed.add(n);
          for (const r of [...detaches]) {
            if (r.figure.isConnected) r.mounted = true;
            if (r.target.isConnected && (r.figure.isConnected || !(r.mounted || removed.has(r.figure)))) {
              r.seen = true;
              watchRoots(r.target);
            }
            // A chart mounted detached may attach later; only one that was attached (or whose figure was explicitly removed) is released.
            else if (r.seen || removed.has(r.figure)) { detaches.delete(r); try { r.listener(); } catch (error) { report(error); } }
          }
          stopDetach();
        });
        try { observer.observe(doc, detachOptions); } catch (error) { observer.disconnect(); throw error; }
        detachObserver = observer;
      }
      // Document subtree records skip shadow trees, so each enclosing shadow root (nested too) is watched as well.
      try { watchRoots(target); } catch (error) { stopDetach(); throw error; }
      detaches.add(record);
      if (!record.seen && !probe) probe = setTimeout(checkUnseen, 100);
      return () => { if (detaches.delete(record)) stopDetach(); };
    },
    theme(root) {
      const theme = themes.get(root);
      if (theme) return theme;
      const supplied = 'read' in root ? root : null;
      const element = supplied ? supplied.element : (root as Element);
      let cached: ThemeTokens | null = null;
      const listeners = new Set<() => void>();
      let mutation: MutationObserver | null = null;
      const release = (): void => {
        if (themes.get(root) === shared) themes.delete(root);
        cached = null;
        mutation?.disconnect();
        mutation = null;
      };
      const shared: SharedTheme = {
        element,
        read(): ThemeTokens {
          if (cached) return cached;
          if (supplied) return (cached = supplied.read());
          const style = view?.getComputedStyle(element);
          const values: Record<string, string> = {};
          if (style) for (const name of names()) { const v = style.getPropertyValue(name).trim(); if (v) values[name] = v; }
          return (cached = { values, forcedColors: !!(media ?? view?.matchMedia?.('(forced-colors: active)'))?.matches });
        },
        invalidate(): void {
          cached = null;
          supplied?.invalidate();
          for (const l of [...listeners]) try { l(); } catch (error) { report(error); }
        },
        subscribe(listener: () => void): () => void {
          const active = themes.get(root);
          if (active && active !== shared) return active.subscribe(listener);
          // Every step is undone if a later one throws, so a failed subscribe leaves nothing listening.
          try {
            if (!listeners.size) {
              if (view?.MutationObserver) {
                mutation = new view.MutationObserver(() => shared.invalidate());
                mutation.observe(element, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
              }
            }
            if (!themeSubscribers && view?.matchMedia) {
              const list = view.matchMedia('(forced-colors: active)');
              list.addEventListener?.('change', onMedia);
              media = list;
            }
          } catch (error) {
            if (!listeners.size) release();
            throw error;
          }
          if (!listeners.has(listener)) {
            themeSubscribers++;
            listeners.add(listener);
            themes.set(root, shared);
          }
          return () => {
            if (!listeners.delete(listener)) return;
            if (!listeners.size) release();
            if (!--themeSubscribers) { media?.removeEventListener?.('change', onMedia); media = null; }
          };
        },
      };
      return shared;
    },
    schedule(job, first) {
      if (first) {
        laters.delete(job);
        if (!firstQueued) { firstQueued = true; queueMicrotask(flushFirst); }
        firsts.add(job);
        return;
      }
      if (firsts.has(job)) return;
      laters.add(job);
      if (frame === null) {
        frame = 0;
        const id = view?.requestAnimationFrame?.(flushLater) ?? setTimeout(flushLater, 16);
        if (frame !== null) frame = id;
      }
    },
    cancel(job) {
      firsts.delete(job);
      laters.delete(job);
      if (!laters.size) cancelFrame();
    },
    counts() {
      let size = 0;
      for (const entry of sizeTargets.values()) size += typeof entry === 'function' ? 1 : entry.size;
      return { size, theme: themeSubscribers, detach: sentinelCount + detaches.size, pending: firsts.size + laters.size + (frame === null ? 0 : 1) };
    },
  };
}
