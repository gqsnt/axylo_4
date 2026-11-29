import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChartDriver } from "../src/shell/contracts";
import { mount } from "../src/shell/index";
import { svgOf } from "../src/shell/runtime";
import { servicesFor } from "../src/shell/services";

const sentinelTag = "axylo-shell-sentinel";
const hook = Symbol.for(sentinelTag);
const idle = { size: 0, theme: 0, detach: 0, pending: 0 };
type Reaction = "connectedCallback" | "disconnectedCallback" | "connectedMoveCallback";
type Sentinel = TestElement & Partial<Record<Reaction, () => void>> & { [hook]?: () => void };

class TestElement extends EventTarget {
  children: TestElement[] = [];
  parentNode: TestElement | null = null;
  hidden = false;
  textContent = "";
  private attributes = new Map<string, string>();

  constructor(
    readonly tagName: string,
    readonly ownerDocument: TestDocument,
  ) {
    super();
  }

  get isConnected(): boolean {
    return this === this.ownerDocument.documentElement || !!this.parentNode?.isConnected;
  }

  get clientWidth(): number {
    this.ownerDocument.frameOrder.push("width");
    return 340;
  }

  get clientHeight(): number {
    this.ownerDocument.frameOrder.push("height");
    return 200;
  }

  get element(): HTMLElement {
    return this as unknown as HTMLElement;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: TestElement[]): void {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
    if (this.isConnected && nodes.length) {
      this.ownerDocument.connectedAppends.push({ target: this, nodes });
      for (const node of nodes) node.react("connectedCallback");
    }
  }

  remove(): void {
    if (!this.parentNode) return;
    const connected = this.isConnected;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
    if (connected) this.react("disconnectedCallback");
  }

  replaceChildren(): void {
    for (const node of [...this.children]) node.remove();
  }

  moveBefore(node: TestElement, before: TestElement | null): void {
    if (!node.parentNode || !node.isConnected || !this.isConnected)
      throw new Error("Expected a connected move");
    const siblings = node.parentNode.children;
    siblings.splice(siblings.indexOf(node), 1);
    node.parentNode = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
    node.react("connectedMoveCallback");
  }

  find(tag: string): TestElement | undefined {
    if (this.tagName === tag) return this;
    for (const child of this.children) {
      const found = child.find(tag);
      if (found) return found;
    }
  }

  private react(name: Reaction): void {
    const callback = (this as Sentinel)[name];
    if (callback) {
      this.ownerDocument.reactions.push(name);
      callback.call(this);
    } else if (name === "connectedMoveCallback") {
      (this as Sentinel).disconnectedCallback?.();
      (this as Sentinel).connectedCallback?.();
    }
    for (const child of this.children) child.react(name);
  }
}

class TestDocument {
  documentElement = new TestElement("html", this);
  connectedAppends: { target: TestElement; nodes: TestElement[] }[] = [];
  reactions: Reaction[] = [];
  frameOrder: string[] = [];
  definitions = new Map<string, typeof TestElement>();
  observers: { notify: (records?: unknown) => void; observations: Map<unknown, MutationObserverInit> }[] = [];
  RealmElement = class extends TestElement {};
  define = vi.fn((name: string, constructor: typeof TestElement) => {
    if (this.definitions.has(name)) throw new Error("Duplicate definition");
    this.definitions.set(name, constructor);
  });
  defaultView: {
    HTMLElement: typeof TestElement;
    customElements?: {
      get: (name: string) => typeof TestElement | undefined;
      define: (name: string, constructor: typeof TestElement) => void;
    };
    getComputedStyle: () => { getPropertyValue: (name: string) => string };
    MutationObserver: new (notify: (records?: unknown) => void) => {
      observe: (target: unknown, options: MutationObserverInit) => void;
      disconnect: () => void;
    };
  };

  constructor(registration: "enabled" | "missing" | "throws" = "enabled") {
    const doc = this;
    if (registration === "throws") {
      this.define.mockImplementation(() => {
        throw new Error("Registration refused");
      });
    }
    this.defaultView = {
      HTMLElement: this.RealmElement,
      customElements:
        registration === "missing"
          ? undefined
          : {
              get: (name) => this.definitions.get(name),
              define: this.define,
            },
      getComputedStyle: () => ({
        getPropertyValue: (name) => (name === "--axylo-stylesheet" ? "1" : ""),
      }),
      MutationObserver: class {
        private observations = new Map<unknown, MutationObserverInit>();

        constructor(notify: (records?: unknown) => void) {
          doc.observers.push({ notify, observations: this.observations });
        }

        observe(target: unknown, options: MutationObserverInit): void {
          this.observations.set(target, options);
        }

        disconnect(): void {
          this.observations.clear();
        }
      },
    };
  }

  get services() {
    return servicesFor(this as unknown as Document);
  }

  createElement(tag: string): TestElement {
    const Element = this.definitions.get(tag) ?? this.RealmElement;
    return new Element(tag, this);
  }

  createElementNS(_namespace: string, tag: string): TestElement {
    return new TestElement(tag, this);
  }

  host(connected = true): TestElement {
    const node = this.createElement("div");
    if (connected) this.documentElement.append(node);
    return node;
  }
}

interface Options {
  value: number;
  label?: string;
}
interface State {
  value: number;
  root: number;
}
type Driver = ChartDriver<Options, State, number>;

function makeDriver(overrides: Partial<Driver> = {}) {
  const summary = vi.fn((state: State) => `Value ${state.value}, root ${state.root}`);
  const measureAndRender = vi.fn<Driver["measureAndRender"]>();
  const driver: Driver = {
    kind: "test",
    prepare: ({ value }) => ({ ok: true, state: { value, root: 0 }, dirty: 1 }),
    summary,
    measureAndRender,
    readPoint: () => null,
    navigate: (state) => {
      state.root++;
      return { focus: 0, rootChanged: true };
    },
    table: () => ({ columns: [], rows: [], page: 0, pageSize: 20, total: 0 }),
    ...overrides,
  };
  return { driver, summary, measureAndRender };
}

function mountOn(
  host: TestElement,
  driver: Driver,
  options: Options = { value: 1 },
  mountShell = mount,
) {
  const cleanup = vi.fn();
  const chart = mountShell(host.element, driver, {
    options,
    features: [{ id: "probe", setup: () => cleanup }],
  });
  return { chart, cleanup };
}

afterEach(() => vi.useRealTimers());

describe("K2b first paint", () => {
  it("summarizes each chart once, batches host reads, and inserts 24 fully populated figures for 24 charts", async () => {
    const doc = new TestDocument();
    const hosts = Array.from({ length: 24 }, () => doc.host());
    doc.connectedAppends.length = 0;
    const { driver, summary, measureAndRender } = makeDriver();
    measureAndRender.mockImplementation((_, env, svg) => {
      doc.frameOrder.push("render");
      expect(svg.isConnected).toBe(false);
      expect(svg.parentNode?.parentNode?.parentNode).toBeNull();
      expect([env.width, env.height]).toEqual([340, 200]);
      for (let i = 0; i < 22; i++)
        (svg as unknown as TestElement).append(doc.createElementNS("svg", "path"));
    });
    const charts = hosts.map((host) => mountOn(host, driver).chart);
    expect(summary).toHaveBeenCalledTimes(24);
    expect(doc.connectedAppends).toEqual([]);
    await Promise.all(charts.map((chart) => chart.ready));
    expect(summary).toHaveBeenCalledTimes(24);
    expect(doc.frameOrder).toEqual([
      ...hosts.flatMap(() => ["width", "height"]),
      ...hosts.map(() => "render"),
    ]);
    expect(doc.connectedAppends).toEqual(
      hosts.map((target) => ({ target, nodes: [target.find("figure")] })),
    );
    for (const host of hosts) {
      expect(host.find("svg")?.children).toHaveLength(22);
      expect(host.find("p")?.textContent).toBe("Value 1, root 0");
    }
    for (const chart of charts) chart.destroy();
    expect(doc.services.counts()).toEqual(idle);
  });

  it("refreshes the summary and label for the accepted options before first paint", async () => {
    const doc = new TestDocument();
    const host = doc.host();
    const { driver, summary, measureAndRender } = makeDriver();
    const { chart } = mountOn(host, driver, { value: 1, label: "Initial" });
    chart.update({ value: 2, label: "Updated" });
    expect(summary).toHaveBeenCalledTimes(1);
    await chart.ready;
    expect(summary).toHaveBeenCalledTimes(2);
    expect(summary).toHaveBeenLastCalledWith({ value: 2, root: 0 });
    expect(measureAndRender).toHaveBeenCalledTimes(1);
    expect(host.find("p")?.textContent).toBe("Value 2, root 0");
    expect(host.find("figure")?.getAttribute("aria-label")).toBe("Updated");
    chart.destroy();
  });

  it("refreshes the summary after an in-place navigation change on a later frame", async () => {
    vi.useFakeTimers();
    const doc = new TestDocument();
    const host = doc.host();
    const { driver, summary } = makeDriver();
    const { chart } = mountOn(host, driver);
    await chart.ready;
    host.find("svg")!.dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter" }));
    await vi.advanceTimersByTimeAsync(16);
    expect(summary).toHaveBeenCalledTimes(2);
    expect(summary.mock.calls[1]![0]).toBe(summary.mock.calls[0]![0]);
    expect(host.find("p")?.textContent).toBe("Value 1, root 1");
    chart.destroy();
  });

  it("rolls back a render that fails after populating the detached SVG", async () => {
    const doc = new TestDocument();
    const host = doc.host();
    doc.connectedAppends.length = 0;
    const { driver, measureAndRender } = makeDriver();
    measureAndRender.mockImplementation((_, __, svg) => {
      (svg as unknown as TestElement).append(doc.createElementNS("svg", "path"));
      throw new Error("Render failed");
    });
    const { chart, cleanup } = mountOn(host, driver);
    await expect(chart.ready).rejects.toThrow("Render failed");
    expect(doc.connectedAppends).toEqual([]);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(doc.services.counts()).toEqual(idle);
  });

  it("does not append when a reentrant render destroys the chart", async () => {
    const doc = new TestDocument();
    const host = doc.host();
    doc.connectedAppends.length = 0;
    const { driver, measureAndRender } = makeDriver();
    const { chart, cleanup } = mountOn(host, driver);
    measureAndRender.mockImplementation(() => chart.destroy());
    await expect(chart.ready).rejects.toThrow("destroyed before ready");
    expect(measureAndRender).toHaveBeenCalledTimes(1);
    expect(doc.connectedAppends).toEqual([]);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(doc.services.counts()).toEqual(idle);
  });
});

describe("K2b detach detection", () => {
  it.each([
    ["host removal", (host: TestElement) => host.remove()],
    ["figure removal by replaceChildren", (host: TestElement) => host.replaceChildren()],
  ] as const)("destroys the mount after %s", async (_, detach) => {
    const doc = new TestDocument();
    const host = doc.host();
    const { chart, cleanup } = mountOn(host, makeDriver().driver);
    await chart.ready;
    const sentinel = host.find(sentinelTag) as Sentinel;
    expect(sentinel.parentNode).toBe(host.find("figure"));
    expect(sentinel).toBeInstanceOf(doc.RealmElement);
    expect(sentinel.hidden).toBe(true);
    detach(host);
    expect(cleanup).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(host.find("figure")).toBeUndefined();
    expect(sentinel[hook]).toBeUndefined();
    expect(doc.services.counts()).toEqual(idle);
  });

  it("survives synchronous reparenting and connected moveBefore", async () => {
    const doc = new TestDocument();
    const host = doc.host();
    const newParent = doc.host();
    const { chart, cleanup } = mountOn(host, makeDriver().driver);
    await chart.ready;
    const sentinel = host.find(sentinelTag);
    newParent.append(host);
    expect(doc.reactions).toEqual(["disconnectedCallback"]);
    await Promise.resolve();
    expect(cleanup).not.toHaveBeenCalled();
    doc.documentElement.moveBefore(host, newParent);
    expect(doc.reactions).toEqual(["disconnectedCallback", "connectedMoveCallback"]);
    await Promise.resolve();
    expect(cleanup).not.toHaveBeenCalled();
    expect(host.find(sentinelTag)).toBe(sentinel);
    host.remove();
    await Promise.resolve();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("clears the live hook before explicit removal and before a queued reaction can use it", async () => {
    const doc = new TestDocument();
    const host = doc.host();
    const { chart, cleanup } = mountOn(host, makeDriver().driver);
    await chart.ready;
    const sentinel = host.find(sentinelTag) as Sentinel;
    const onDetach = vi.fn(sentinel[hook]!);
    sentinel[hook] = onDetach;
    host.remove();
    chart.destroy();
    expect(sentinel[hook]).toBeUndefined();
    expect(doc.reactions).toEqual(["disconnectedCallback"]);
    await Promise.resolve();
    expect(onDetach).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(doc.services.counts()).toEqual(idle);
  });

  it.each(["destroy", "remove host before frame 1", "remove host during render"] as const)(
    "cleans up without connecting the figure when asked to %s",
    async (action) => {
      const doc = new TestDocument();
      const host = doc.host();
      const { driver, measureAndRender } = makeDriver();
      const { chart, cleanup } = mountOn(host, driver);
      const svg = svgOf(chart) as unknown as TestElement;
      const sentinel = svg.parentNode!.parentNode!.find(sentinelTag) as Sentinel;
      doc.connectedAppends.length = 0;
      if (action === "destroy") chart.destroy();
      else if (action === "remove host before frame 1") host.remove();
      else measureAndRender.mockImplementation(() => host.remove());
      await expect(chart.ready).rejects.toThrow("destroyed before ready");
      expect(measureAndRender).toHaveBeenCalledTimes(
        action === "remove host during render" ? 1 : 0,
      );
      expect(sentinel[hook]).toBeUndefined();
      expect(doc.connectedAppends).toEqual([]);
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(doc.services.counts()).toEqual(idle);
    },
  );

  it("keeps an unconnected mount without a detach observer or probe and still observes theme attributes", async () => {
    vi.useFakeTimers();
    const doc = new TestDocument();
    const host = doc.host(false);
    const { driver, measureAndRender } = makeDriver();
    const { chart, cleanup } = mountOn(host, driver);
    await chart.ready;
    expect(host.find("figure")?.isConnected).toBe(false);
    expect(doc.observers).toHaveLength(1);
    const [theme] = doc.observers;
    expect([...theme!.observations]).toEqual([
      [
        doc.documentElement,
        {
          attributes: true,
          attributeFilter: ["class", "style", "data-theme"],
        },
      ],
    ]);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(cleanup).not.toHaveBeenCalled();
    theme!.notify();
    await vi.advanceTimersByTimeAsync(16);
    expect(measureAndRender).toHaveBeenCalledTimes(2);
    doc.documentElement.append(host);
    chart.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(doc.services.counts()).toEqual(idle);
    expect(theme!.observations.size).toBe(0);
  });

  it.each(["missing", "throws"] as const)(
    "uses document observation and the unseen probe when registration is %s",
    async (registration) => {
      vi.useFakeTimers();
      const doc = new TestDocument(registration);
      const host = doc.host(false);
      const { chart, cleanup } = mountOn(host, makeDriver().driver);
      await chart.ready;
      expect(host.find(sentinelTag)).toBeUndefined();
      expect(doc.define).toHaveBeenCalledTimes(registration === "throws" ? 1 : 0);
      expect(doc.observers).toHaveLength(2);
      const detach = doc.observers.find(({ observations }) => observations.has(doc))!;
      expect(detach.observations.get(doc)).toEqual({ subtree: true, childList: true });
      expect(vi.getTimerCount()).toBe(1);
      doc.documentElement.append(host);
      await vi.advanceTimersByTimeAsync(100);
      expect(vi.getTimerCount()).toBe(0);
      expect(cleanup).not.toHaveBeenCalled();
      host.remove();
      detach.notify();
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(doc.services.counts()).toEqual(idle);
      expect(doc.observers.every(({ observations }) => observations.size === 0)).toBe(true);
    },
  );

  it("reuses the registered class across shell copies and observes a same-task attach and removal", async () => {
    const doc = new TestDocument();
    const first = mountOn(doc.host(), makeDriver().driver);
    await first.chart.ready;
    vi.resetModules();
    const { mount: secondMount } = await import("../src/shell/index");
    const { servicesFor: secondServices } = await import("../src/shell/services");
    expect(secondMount).not.toBe(mount);
    const host = doc.host(false);
    const second = mountOn(host, makeDriver().driver, { value: 2 }, secondMount);
    await second.chart.ready;
    expect(doc.define).toHaveBeenCalledTimes(1);
    expect(host.find(sentinelTag)).toBeInstanceOf(doc.definitions.get(sentinelTag)!);
    doc.documentElement.append(host);
    host.remove();
    await Promise.resolve();
    expect(second.cleanup).toHaveBeenCalledTimes(1);
    expect(first.cleanup).not.toHaveBeenCalled();
    expect(secondServices(doc as unknown as Document).counts()).toEqual(idle);
    first.chart.destroy();
    expect(doc.services.counts()).toEqual(idle);
  });
});

describe("K2b fallback figure detach", () => {
  it.each(["missing", "throws"] as const)(
    "destroys a connected mount whose figure is replaced, also before the first records (%s registration)",
    async (registration) => {
      const doc = new TestDocument(registration);
      const deliver = (records?: unknown) => {
        for (const o of [...doc.observers]) if (o.observations.size) o.notify(records);
      };
      const early = doc.host();
      const a = mountOn(early, makeDriver().driver);
      const late = doc.host();
      const b = mountOn(late, makeDriver().driver, { value: 2 });
      await Promise.all([a.chart.ready, b.chart.ready]);
      const lateFigure = late.find("figure");
      // Synchronous reparenting keeps both mounts.
      const other = doc.host();
      other.append(early);
      deliver([{ removedNodes: [early] }]);
      expect(a.cleanup).not.toHaveBeenCalled();
      expect(b.cleanup).not.toHaveBeenCalled();
      // `early` was seen connected; its replacement record-free delivery still releases it.
      early.replaceChildren();
      deliver([]);
      expect(a.cleanup).toHaveBeenCalledTimes(1);
      // `late` was appended and is replaced before any record names it as connected.
      const fresh = new TestDocument(registration);
      const host = fresh.host();
      const c = mountOn(host, makeDriver().driver);
      await c.chart.ready;
      const figure = host.find("figure");
      host.replaceChildren();
      for (const o of [...fresh.observers]) if (o.observations.size) o.notify([{ removedNodes: [figure] }]);
      expect(c.cleanup).toHaveBeenCalledTimes(1);
      expect(b.cleanup).not.toHaveBeenCalled();
      expect(lateFigure?.isConnected).toBe(true);
      b.chart.destroy();
      expect(doc.services.counts()).toEqual(idle);
      expect(fresh.services.counts()).toEqual(idle);
    },
  );
});
