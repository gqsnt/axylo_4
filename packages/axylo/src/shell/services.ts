// Document-level services shared by every shell chart in one document. Kept in a WeakMap keyed by the
// Document so a detached document and its observers are collectable; each observer disconnects when its
// last subscriber leaves, so destroyed charts leave nothing listening.
import type { ThemeRoot, ThemeTokens } from './contracts.js';

/** A unit of frame work: every job's read runs before any job's write, so N charts cause one layout. */
const SENTINEL = 'axylo-shell-sentinel';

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
  observeSize(target: Element, listener: (rect?: DOMRectReadOnly) => void): () => void;
  /** The shared theme for an element, or a shared cache and invalidation fan-out over a supplied root. */
  theme(root: Element | ThemeRoot): SharedTheme;
  /** Calls `listener` once when a target that has been connected leaves the document. */
  watchDetach(target: Element, listener: () => void): () => void;
  /** `first` runs in this task's microtask; later work coalesces onto the next animation frame. */
  schedule(job: FrameJob, first: boolean): void;
  cancel(job: FrameJob): void;
  /** Live subscriber counts, for leak checks. */
  counts(): { size: number; theme: number; detach: number; pending: number };
}

const registry = new WeakMap<Document, DocumentServices>();

export function servicesFor(doc: Document): DocumentServices {
  let services = registry.get(doc);
  if (!services) registry.set(doc, (services = create(doc)));
  return services;
}

function create(doc: Document): DocumentServices {
  const view = doc.defaultView;
  const sizeTargets = new Map<Element, Set<(rect?: DOMRectReadOnly) => void>>();
  let resizeObserver: ResizeObserver | null = null;
  const themes = new Map<Element | ThemeRoot, SharedTheme & { count(): number }>();
  let themeSubscribers = 0;
  let media: MediaQueryList | null = null;
  const onMedia = (): void => { for (const t of themes.values()) t.invalidate(); };

  // First frames run in the creating task's microtask; later work waits for a frame.
  // Kept apart so a new chart's first frame never steals or orphans a queued frame.
  const firsts = new Set<FrameJob>();
  const laters = new Set<FrameJob>();
  let microtask = false;
  let frame = 0;
  let usesFrame = false;
  const run = (set: Set<FrameJob>): void => {
    const jobs = [...set];
    set.clear();
    // A failing chart must not stop the others' reads or writes.
    // Failures are handled after the read pass so a failed chart's cleanup cannot write between sibling reads.
    const failed = new Map<FrameJob, unknown>();
    for (const job of jobs) try { job.read(); } catch (error) { failed.set(job, error); }
    for (const [job, error] of failed) fail(job, error);
    for (const job of jobs) if (!failed.has(job)) try { job.write(); } catch (error) { fail(job, error); }
  };
  const fail = (job: FrameJob, error: unknown): void => {
    let consumed = false;
    try { consumed = job.fail(error); } catch (inner) { report(inner); }
    if (!consumed) report(error);
  };
  const detaches = new Set<{ target: Element; seen: boolean; listener: () => void }>();
  let detachObserver: MutationObserver | null = null;
  let probe: ReturnType<typeof setTimeout> | 0 = 0;
  const stopProbe = (): void => { if (probe) clearTimeout(probe); probe = 0; };
  const stopDetach = (): void => { if (!detaches.size) { stopProbe(); detachObserver?.disconnect(); detachObserver = null; } };
  // Shadow-root observers can only be added once a target is connected, so watch its enclosing roots then.
  const watchRoots = (target: Element): void => {
    for (let root = target.getRootNode?.() as Node | undefined; root && 'host' in root; root = (root as ShadowRoot).host.getRootNode()) {
      detachObserver?.observe(root, { childList: true, subtree: true });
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
  const flushFirst = (): void => { microtask = false; run(firsts); };
  const flushLater = (): void => { frame = 0; run(laters); };
  const cancelFrame = (): void => {
    if (!frame) return;
    if (usesFrame) view?.cancelAnimationFrame?.(frame); else clearTimeout(frame);
    frame = 0;
  };
  const report = (error: unknown): void => { queueMicrotask(() => { throw error; }); };

  return {
    observeSize(target, listener) {
      const Observer = view?.ResizeObserver;
      if (!Observer) return () => {};
      let set = sizeTargets.get(target);
      if (!set) {
        // Record the target only once observe() succeeded, and drop an observer nobody else holds.
        const observer = (resizeObserver ??= new Observer((entries) => {
          for (const entry of entries) for (const l of [...(sizeTargets.get(entry.target) ?? [])]) try { l(entry.contentRect); } catch (error) { report(error); }
        }));
        try { observer.observe(target); } catch (error) {
          if (!sizeTargets.size) { resizeObserver = null; observer.disconnect(); }
          throw error;
        }
        sizeTargets.set(target, (set = new Set()));
      }
      const own = set;
      own.add(listener);
      return () => {
        if (!own.delete(listener) || own.size) return;
        sizeTargets.delete(target);
        resizeObserver?.unobserve(target);
        if (!sizeTargets.size) { resizeObserver?.disconnect(); resizeObserver = null; }
      };
    },
    watchDetach(target, listener) {
      const Observer = view?.MutationObserver;
      if (!Observer) return () => {};
      const record = { target, seen: !!target.isConnected, listener };
      if (!detachObserver) {
        const observer = new Observer(() => {
          for (const r of [...detaches]) {
            if (r.target.isConnected) { if (!r.seen) { r.seen = true; watchRoots(r.target); } }
            // A chart mounted detached may attach later; only one that was attached and left is released.
            else if (r.seen) { detaches.delete(r); try { r.listener(); } catch (error) { report(error); } }
          }
          stopDetach();
        });
        try { observer.observe(doc, { childList: true, subtree: true }); } catch (error) { observer.disconnect(); throw error; }
        detachObserver = observer;
      }
      // Document subtree records skip shadow trees, so each enclosing shadow root (nested too) is watched as well.
      try { watchRoots(target); } catch (error) { stopDetach(); throw error; }
      detaches.add(record);
      let sentinel: Element | null = null;
      if (!record.seen) {
        // A connection that comes and goes inside one task reaches neither the observer nor the poll, but an
        // upgraded custom element's connectedCallback runs synchronously on insertion, even into closed roots.
        const registry = view?.customElements;
        // The hook lives on the element under a realm-wide key: a separately bundled shell copy may own the
        // registered class, and only Symbol.for is shared between copies.
        const hook = Symbol.for(SENTINEL);
        if (registry) {
          try {
            if (!registry.get(SENTINEL)) {
              const Base = (view as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement;
              registry.define(SENTINEL, class extends Base { connectedCallback(): void { (this as unknown as Record<symbol, (() => void) | undefined>)[Symbol.for(SENTINEL)]?.(); } });
            }
            const marker = (sentinel = doc.createElement(SENTINEL));
            (marker as unknown as Record<symbol, (() => void) | undefined>)[hook] = () => {
              if (!detaches.has(record)) return;
              if (!record.seen) { record.seen = true; watchRoots(target); }
              delete (marker as unknown as Record<symbol, unknown>)[hook]; marker.remove(); sentinel = null;
            };
            target.append(marker);
          } catch { sentinel?.remove(); sentinel = null; }
        }
      }
      if (!record.seen && !probe) probe = setTimeout(checkUnseen, 100);
      return () => {
        if (sentinel) { delete (sentinel as unknown as Record<symbol, unknown>)[Symbol.for(SENTINEL)]; sentinel.remove(); sentinel = null; }
        if (detaches.delete(record)) stopDetach();
      };
    },
    theme(root) {
      let theme = themes.get(root);
      if (theme) return theme;
      const supplied = 'read' in root ? root : null;
      const element = supplied ? supplied.element : (root as Element);
      let cached: ThemeTokens | null = null;
      const listeners = new Set<() => void>();
      let mutation: MutationObserver | null = null;
      const release = (): void => {
        mutation?.disconnect();
        mutation = null;
        if (themes.get(root) === shared) themes.delete(root);
      };
      const shared = {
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
        count: () => listeners.size,
        subscribe(listener: () => void): () => void {
          // Every step is undone if a later one throws, so a failed subscribe leaves nothing listening.
          let mediaAdded = false;
          try {
            if (!listeners.size) {
              const Observer = view?.MutationObserver;
              if (Observer) {
                mutation = new Observer(() => shared.invalidate());
                mutation.observe(element, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
              }
            }
            if (!themeSubscribers && view?.matchMedia) {
              const list = view.matchMedia('(forced-colors: active)');
              list.addEventListener?.('change', onMedia);
              media = list;
            }
            mediaAdded = true;
            themeSubscribers++;
          } catch (error) {
            if (!mediaAdded && !themeSubscribers) media = null;
            if (!listeners.size) release();
            throw error;
          }
          listeners.add(listener);
          return () => {
            if (!listeners.delete(listener)) return;
            if (!listeners.size) release();
            if (!--themeSubscribers) { media?.removeEventListener?.('change', onMedia); media = null; }
          };
        },
      };
      themes.set(root, (theme = shared));
      return theme;
    },
    schedule(job, first) {
      if (first) {
        laters.delete(job);
        firsts.add(job);
        if (!microtask) { microtask = true; queueMicrotask(() => { if (microtask) flushFirst(); }); }
        return;
      }
      if (firsts.has(job)) return;
      laters.add(job);
      if (!frame) {
        usesFrame = !!view?.requestAnimationFrame;
        frame = usesFrame ? view!.requestAnimationFrame(flushLater) : (setTimeout(flushLater, 16) as unknown as number);
      }
    },
    cancel(job) {
      firsts.delete(job);
      laters.delete(job);
      if (!laters.size) cancelFrame();
      if (!firsts.size) microtask = false;
    },
    counts: () => ({ size: [...sizeTargets.values()].reduce((n, s) => n + s.size, 0), theme: themeSubscribers, detach: detaches.size, pending: firsts.size + laters.size + (frame ? 1 : 0) }),
  };
}
