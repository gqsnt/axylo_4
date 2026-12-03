import { describe, expect, it, vi } from "vitest";
import { servicesFor } from "../src/shell/services.js";

const empty = { size: 0, theme: 0, detach: 0, pending: 0 };

function observers() {
  const instances: Observer[] = [];
  let rejectedTarget: object | undefined;

  class Observer {
    readonly targets = new Set<object>();
    disconnects = 0;

    constructor() {
      instances.push(this);
    }

    observe(target: object): void {
      this.targets.add(target);
      if (target === rejectedTarget) throw new Error("Observation failed");
    }

    unobserve(target: object): void {
      this.targets.delete(target);
    }

    disconnect(): void {
      this.disconnects++;
      this.targets.clear();
    }
  }

  return {
    Observer,
    instances,
    reject(target?: object) {
      rejectedTarget = target;
    },
  };
}

function fixture() {
  const resize = observers();
  const detach = observers();
  const view = { ResizeObserver: resize.Observer, MutationObserver: detach.Observer };
  const doc = { defaultView: view } as unknown as Document;
  return { doc, view, resize, detach, services: servicesFor(doc) };
}

const element = (isConnected = true) => ({ isConnected }) as HTMLElement;
const noop = () => {};

describe("disconnected document observers", () => {
  it("reuses one instance of each observer across 100 cycles and disconnects on the last release", () => {
    const { doc, resize, detach, services } = fixture();

    for (let cycle = 1; cycle <= 100; cycle++) {
      const first = element();
      const second = element();
      const stopFirstSize = services.observeSize(first, noop);
      const stopSecondSize = services.observeSize(second, noop);
      const stopFirstDetach = services.watchDetach(first, first, noop);
      const stopSecondDetach = services.watchDetach(second, second, noop);

      expect(resize.instances).toHaveLength(1);
      expect(detach.instances).toHaveLength(1);
      const sizeObserver = resize.instances[0]!;
      const detachObserver = detach.instances[0]!;
      expect(sizeObserver.targets).toEqual(new Set([first, second]));
      expect(detachObserver.targets).toEqual(new Set([doc]));

      stopFirstSize();
      stopFirstDetach();
      expect(sizeObserver.targets).toEqual(new Set([second]));
      expect(sizeObserver.disconnects).toBe(cycle - 1);
      expect(detachObserver.disconnects).toBe(cycle - 1);
      expect(services.counts()).toEqual({ ...empty, size: 1, detach: 1 });

      stopSecondSize();
      stopSecondDetach();
      stopSecondSize();
      stopSecondDetach();
      expect(sizeObserver.targets.size).toBe(0);
      expect(detachObserver.targets.size).toBe(0);
      expect(sizeObserver.disconnects).toBe(cycle);
      expect(detachObserver.disconnects).toBe(cycle);
      expect(services.counts()).toEqual(empty);
    }
  });

  it("switches to replacement constructors once the existing subscriptions drain", () => {
    const { view, resize, detach, services } = fixture();
    const first = element();
    const second = element();
    const stopFirstSize = services.observeSize(first, noop);
    const stopFirstDetach = services.watchDetach(first, first, noop);

    const nextResize = observers();
    const nextDetach = observers();
    view.ResizeObserver = nextResize.Observer;
    view.MutationObserver = nextDetach.Observer;
    const stopSecondSize = services.observeSize(second, noop);
    const stopSecondDetach = services.watchDetach(second, second, noop);
    expect(nextResize.instances).toHaveLength(0);
    expect(nextDetach.instances).toHaveLength(0);
    expect(resize.instances[0]!.targets).toEqual(new Set([first, second]));

    stopFirstSize();
    stopFirstDetach();
    stopSecondSize();
    stopSecondDetach();
    const stopSize = services.observeSize(first, noop);
    const stopDetach = services.watchDetach(first, first, noop);
    expect(nextResize.instances).toHaveLength(1);
    expect(nextDetach.instances).toHaveLength(1);
    stopSize();
    stopDetach();
    expect(services.counts()).toEqual(empty);
  });

  it("disconnects cached observers when restarting observation throws and permits retry", () => {
    const { doc, resize, detach, services } = fixture();
    const target = element();
    services.observeSize(target, noop)();
    services.watchDetach(target, target, noop)();

    resize.reject(target);
    detach.reject(doc);
    expect(() => services.observeSize(target, noop)).toThrow("Observation failed");
    expect(() => services.watchDetach(target, target, noop)).toThrow("Observation failed");
    expect(resize.instances[0]!.disconnects).toBe(2);
    expect(detach.instances[0]!.disconnects).toBe(2);
    expect(resize.instances[0]!.targets.size).toBe(0);
    expect(detach.instances[0]!.targets.size).toBe(0);
    expect(services.counts()).toEqual(empty);

    resize.reject();
    detach.reject();
    services.observeSize(target, noop)();
    services.watchDetach(target, target, noop)();
    expect(resize.instances).toHaveLength(1);
    expect(detach.instances).toHaveLength(1);
    expect(services.counts()).toEqual(empty);
  });

  it("clears the detached-target probe when the last watcher releases", () => {
    vi.useFakeTimers();
    try {
      const { detach, services } = fixture();
      const target = element(false);
      const stop = services.watchDetach(target, target, noop);
      expect(vi.getTimerCount()).toBe(1);
      stop();
      expect(vi.getTimerCount()).toBe(0);
      expect(detach.instances[0]!.targets.size).toBe(0);
      expect(services.counts()).toEqual(empty);
    } finally {
      vi.useRealTimers();
    }
  });
});
