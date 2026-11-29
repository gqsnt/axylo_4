// Physical Floor F0-bare: minimal static SVG + ARIA figure + 1 path, zero data processing.
// Establishes the pure browser DOM/SVG/ARIA floor on the exact same Chrome host.
const SVG = 'http://www.w3.org/2000/svg';

export default {
  id: 'f0-bare',
  library: 'floor',
  version: '0.0.0',
  config: 'F0-bare static SVG+ARIA floor',
  floor: true,
  available: () => ({ ok: true }),
  create(el, fix) {
    const w = el.clientWidth || 640;
    const h = el.clientHeight || 360;
    const fig = document.createElement('figure');
    fig.setAttribute('role', 'figure');
    fig.setAttribute('aria-label', fix.title ?? 'Floor');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'application');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', `M48,${h - 28}L${w - 12},12`);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', '#1f77b4');
    svg.appendChild(p);
    fig.appendChild(svg);
    el.appendChild(fig);
    let newest = fix.x?.at(-1);
    return {
      ready: Promise.resolve(),
      append(x) { newest = x; },
      zoom() {},
      drawnNewestX: () => newest,
      describe: () => null,
      destroy() { fig.remove(); },
    };
  },
};
