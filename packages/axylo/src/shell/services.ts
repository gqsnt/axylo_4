// Document-level services shared by every shell chart in one document. Kept in a WeakMap keyed by the
// Document so a detached document and its observers are collectable; each observer disconnects when its
// last subscriber leaves, so destroyed charts leave nothing listening.
import type { ThemeRoot, ThemeTokens } from "./contracts.js";
import { attachDetachSentinel } from "./dom.js";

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
const names = (): string[] =>
  (tokenNames ??= [
    ...(__DEV__ ? ["--axylo-stylesheet"] : []),
    ..."background text muted axis grid reference focus backdrop font-family font-size font-weight line-height letter-spacing series-1 series-2 series-3 series-4 series-5 series-6 series-7 series-8"
      .split(" ")
      .map((n) => "--axylo-" + n),
  ]);

export interface SharedTheme extends ThemeRoot {
  subscribe(listener: () => void): () => void;
}

export interface DocumentServices {
  observeSize(target: Element, listener: (rect?: DOMRectReadOnly) => void): () => void;
  observeChartSize(
    target: Element,
    stage: Element,
    listener: (rect?: DOMRectReadOnly) => void,
  ): () => void;
  /** The shared theme for an element, or a shared cache and invalidation fan-out over a supplied root. */
  theme(root: Element | ThemeRoot): SharedTheme;
  /** Releases a mounted figure when it leaves the document. */
  watchDetach(target: Element, figure: HTMLElement, listener: () => void): () => void;
  /** `first` runs in this task's microtask; later work coalesces onto the next animation frame. */
  schedule(job: FrameJob, first: boolean): void;
  cancel(job: FrameJob): void;
  /** Live subscriber counts, for leak checks. */
  counts(): { size: number; theme: number; detach: number; pending: number };
}

const registry = new WeakMap<Document, DocumentServices>();

export function servicesFor(doc: Document): DocumentServices {
  const found = registry.get(doc);
  if (found) return found;
  const services = create(doc);
  registry.set(doc, services);
  return services;
}

function create(doc: Document): DocumentServices {
  const view = doc.defaultView;
  const sizeTargets = new Map<Element, Set<(rect?: DOMRectReadOnly) => void>>();
  let resizeObserver: ResizeObserver | null = null;
  let resizeObserverCtor: typeof ResizeObserver | undefined;
  const themes = new Map<Element | ThemeRoot, SharedTheme>();
  let themeSubscribers = 0;
  let media: MediaQueryList | null = null;
  const forced = "(forced-colors: active)";
  const onMedia = (): void => {
    for (const t of themes.values()) t.invalidate();
  };

  // First frames run in the creating task's microtask; later work waits for a frame.
  // Kept apart so a new chart's first frame never steals or orphans a queued frame.
  const firsts = new Set<FrameJob>();
  const laters = new Set<FrameJob>();

  let frame: number | ReturnType<typeof setTimeout> | null = null;
  const run = (set: Set<FrameJob>): void => {
    const jobs = [...set];
    set.clear();
    // A failing chart must not stop the others' reads or writes.
    // Failures are handled after the read pass so a failed chart's cleanup cannot write between sibling reads.
    let failed: Map<FrameJob, unknown> | undefined;
    for (const job of jobs)
      try {
        job.read();
      } catch (error) {
        (failed ??= new Map()).set(job, error);
      }
    if (failed) for (const [job, error] of failed) fail(job, error);
    for (const job of jobs)
      if (!failed?.has(job))
        try {
          job.write();
        } catch (error) {
          fail(job, error);
        }
  };
  const fail = (job: FrameJob, error: unknown): void => {
    try {
      if (job.fail(error)) return;
    } catch (inner) {
      report(inner);
    }
    report(error);
  };
  let sentinelCount = 0;
  const detaches = new Set<{
    target: Element;
    figure: Element;
    seen: boolean;
    mounted: boolean;
    listener: () => void;
  }>();
  let detachObserver: MutationObserver | undefined;
  let observingDetach: MutationObserver | undefined;
  let probe: ReturnType<typeof setTimeout> | 0 = 0;
  const detachOptions = { childList: true, subtree: true };
  const stopDetach = (): void => {
    if (detaches.size) return;
    clearTimeout(probe);
    probe = 0;
    observingDetach?.disconnect();
    observingDetach = undefined;
  };
  // Shadow-root observers can only be added once a target is connected, so watch its enclosing roots then.
  const watchRoots = (target: Element): void => {
    for (
      let root = target.getRootNode?.() as Node | undefined;
      root && "host" in root;
      root = (root as ShadowRoot).host.getRootNode()
    ) {
      observingDetach?.observe(root, detachOptions);
    }
  };
  // Insertion into an already-connected shadow tree reaches no document record, so unresolved targets are polled.
  const checkUnseen = (): void => {
    probe = 0;
    let pending = false;
    for (const r of detaches)
      if (!r.seen) {
        if ((r.seen = r.target.isConnected)) watchRoots(r.target);
        else pending = true;
      }
    if (pending && observingDetach) probe = setTimeout(checkUnseen, 100);
  };
  const flushFirst = (): void => run(firsts);
  const flushLater = (): void => {
    frame = null;
    run(laters);
  };
  const cancelFrame = (): void => {
    if (frame === null) return;
    if (view?.requestAnimationFrame) view.cancelAnimationFrame?.(frame as number);
    else clearTimeout(frame);
    frame = null;
  };
  const report = (error: unknown): void => {
    queueMicrotask(() => {
      throw error;
    });
  };

  // Cached observers outlive subscriptions, so their callbacks must not close over registration scopes.
  const onResize = (entries: ResizeObserverEntry[]): void => {
    // A chart observing both the stage and host samples the same client box for either entry.
    const notified = new Set();
    for (const entry of entries)
      for (const l of [...(sizeTargets.get(entry.target) ?? [])]) {
        if (notified.has(l)) continue;
        notified.add(l);
        try {
          l(entry.contentRect);
        } catch (error) {
          report(error);
        }
      }
  };
  const onDetach = (records: MutationRecord[]): void => {
    // A figure appended and replaced before delivery is never seen connected, so its removal record counts too.
    const removed = new Set<Node>();
    for (const m of records ?? []) for (const n of m.removedNodes) removed.add(n);
    for (const r of [...detaches]) {
      const connected = r.figure.isConnected;
      const gone = removed.has(r.figure);
      r.mounted ||= connected;
      if (r.target.isConnected && (connected || !(r.mounted || gone))) {
        if (!r.seen) {
          r.seen = true;
          watchRoots(r.target);
        }
      }
      // A chart mounted detached may attach later; only one that was attached (or whose figure was explicitly removed) is released.
      else if (r.seen || gone) {
        detaches.delete(r);
        try {
          r.listener();
        } catch (error) {
          report(error);
        }
      }
    }
    stopDetach();
  };

  const services: DocumentServices = {
    observeSize(target, listener) {
      const Observer = view?.ResizeObserver;
      if (!Observer) return () => {};
      let set = sizeTargets.get(target);
      if (!set) {
        // A constructor change can replace the cached observer once it has no targets.
        if (!sizeTargets.size && resizeObserverCtor !== Observer) resizeObserver = null;
        const observer = (resizeObserver ??= new (resizeObserverCtor = Observer)(onResize));
        try {
          observer.observe(target);
        } catch (error) {
          if (!sizeTargets.size) observer.disconnect();
          throw error;
        }
        sizeTargets.set(target, (set = new Set()));
      }
      const own = set;
      own.add(listener);
      return () => {
        if (!own.delete(listener) || own.size) return;
        sizeTargets.delete(target);
        resizeObserver!.unobserve(target);
        if (!sizeTargets.size) resizeObserver!.disconnect();
      };
    },
    observeChartSize(target, stage, listener) {
      const stopHost = services.observeSize(target, listener);
      try {
        const stopStage = services.observeSize(stage, listener);
        return () => {
          try {
            stopHost();
          } finally {
            stopStage();
          }
        };
      } catch (error) {
        stopHost();
        throw error;
      }
    },
    watchDetach(target, figure, listener) {
      const clearSentinel = attachDetachSentinel(doc, figure, listener);
      if (clearSentinel) {
        sentinelCount++;
        return () => {
          if (clearSentinel()) sentinelCount--;
        };
      }

      const Observer = view?.MutationObserver ?? globalThis.MutationObserver;
      if (!Observer) return () => {};
      const record = { target, figure, seen: !!target.isConnected, mounted: false, listener };
      try {
        if (!observingDetach) {
          observingDetach = detachObserver =
            (detachObserver?.constructor === Observer && detachObserver) || new Observer(onDetach);
          observingDetach.observe(doc, detachOptions);
        }
        // Document subtree records skip enclosing shadow trees.
        watchRoots(target);
      } catch (error) {
        stopDetach();
        throw error;
      }
      detaches.add(record);
      if (!record.seen && !probe) probe = setTimeout(checkUnseen, 100);
      return () => {
        if (detaches.delete(record)) stopDetach();
      };
    },
    theme(root) {
      const theme = themes.get(root);
      if (theme) return theme;
      const supplied = "read" in root ? root : null;
      const element = supplied ? supplied.element : (root as Element);
      let cached: ThemeTokens | null = null;
      const listeners = new Set<() => void>();
      let mutation: MutationObserver | null = null;
      const release = (): void => {
        mutation?.disconnect();
        mutation = cached = null;
        if (themes.get(root) === shared) themes.delete(root);
      };
      const shared: SharedTheme = {
        element,
        read(): ThemeTokens {
          if (cached) return cached;
          if (supplied) return (cached = supplied.read());
          const style = view?.getComputedStyle(element);
          const values: Record<string, string> = {};
          if (style)
            for (const name of names()) {
              const v = style.getPropertyValue(name).trim();
              if (v) values[name] = v;
            }
          return (cached = {
            values,
            forcedColors: !!(media ?? view?.matchMedia?.(forced))?.matches,
          });
        },
        invalidate(): void {
          cached = null;
          supplied?.invalidate();
          for (const l of [...listeners])
            try {
              l();
            } catch (error) {
              report(error);
            }
        },
        subscribe(listener: () => void): () => void {
          const active = themes.get(root);
          if (active && active !== shared) return active.subscribe(listener);
          // Every step is undone if a later one throws, so a failed subscribe leaves nothing listening.
          try {
            if (!listeners.size) {
              if (view?.MutationObserver) {
                mutation = new view.MutationObserver(() => shared.invalidate());
                mutation.observe(element, {
                  attributes: true,
                  attributeFilter: ["class", "style", "data-theme"],
                });
              }
            }
            if (!themeSubscribers && view?.matchMedia) {
              const list = view.matchMedia(forced);
              list.addEventListener?.("change", onMedia);
              media = list;
            }
          } catch (error) {
            if (!listeners.size) release();
            throw error;
          }
          if (!listeners.size) themes.set(root, shared);
          if (!listeners.has(listener)) themeSubscribers++;
          listeners.add(listener);
          return () => {
            if (!listeners.delete(listener)) return;
            if (!listeners.size) release();
            if (!--themeSubscribers) {
              media?.removeEventListener?.("change", onMedia);
              media = null;
            }
          };
        },
      };
      return shared;
    },
    schedule(job, first) {
      if (first) {
        laters.delete(job);
        if (!firsts.size) queueMicrotask(flushFirst);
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
    counts: () => ({
      size: [...sizeTargets.values()].reduce((n, s) => n + s.size, 0),
      theme: themeSubscribers,
      detach: sentinelCount + detaches.size,
      pending: firsts.size + laters.size + (frame === null ? 0 : 1),
    }),
  };
  return services;
}
