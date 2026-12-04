import { signals } from "./shared.mjs";
export function prepare(_product, fix, _tier, box) {
  return (host) => {
    const signal = signals();
    let domain = [0, fix.count - 1],
      offset = 0,
      size = [box.width, box.height];
    signal.draw();
    signal.complete();
    return {
      signal,
      bounds: () => host.getBoundingClientRect(),
      dimensions: () => size,
      resize: (w, h) => {
        size = [w, h];
        signal.draw();
      },
      domain: () => domain,
      zoom: (lo, hi) => {
        domain = [lo, hi];
        signal.draw();
      },
      window: () => [fix.count, fix.count + offset - 1],
      append: (i) => {
        offset = i;
        signal.draw();
      },
      hoverState: () => null,
      projection: () => null,
      content: () => ({
        legendItems: 0,
        guideVisible: false,
        tooltipVisible: false,
        activeValues: 0,
        animation: false,
      }),
      destroy() {},
    };
  };
}
