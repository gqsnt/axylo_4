import { signals } from "./shared.mjs";
export function prepare(_product, fix, _tier, box) {
  const signal = signals();
  let domain,
    offset = 0,
    size = [box.width, box.height];
  return (host) => {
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
      destroy() {},
    };
  };
}
