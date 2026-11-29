// Physical Floor F0-work: minimal columnar min/max pixel decimation + static SVG + ARIA figure.
// Establishes the exact work-equivalent physical floor with zero library abstractions.
const SVG = 'http://www.w3.org/2000/svg';
const COLORS = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd'];

function encode(x, y, x0, x1, y0, y1, pl, pt, pw, ph) {
  const n = x.length;
  if (!n) return '';
  const kx = pw / (x1 - x0 || 1), ky = ph / (y1 - y0 || 1), pb = pt + ph;
  const dec = n > 2 * pw;
  let d = '', pen = false;
  if (!dec) {
    for (let i = 0; i < n; i++) {
      const v = y[i];
      if (!Number.isFinite(v)) { pen = false; continue; }
      d += (pen ? 'L' : 'M') + Math.round((pl + (x[i] - x0) * kx) * 10) / 10 + ',' + Math.round((pb - (v - y0) * ky) * 10) / 10;
      pen = true;
    }
    return d;
  }
  let col = NaN, fI = -1, mnI = -1, mxI = -1, lI = -1, mnV = Infinity, mxV = -Infinity;
  const put = (i) => {
    d += (pen ? 'L' : 'M') + Math.round((pl + (x[i] - x0) * kx) * 10) / 10 + ',' + Math.round((pb - (y[i] - y0) * ky) * 10) / 10;
    pen = true;
  };
  const flush = () => {
    if (fI < 0) return;
    let a = fI, b = mnI, c = mxI;
    if (b > c) { const t = b; b = c; c = t; }
    put(a);
    if (b !== a) put(b);
    if (c !== b && c !== a) put(c);
    if (lI !== c && lI !== b && lI !== a) put(lI);
    fI = -1;
  };
  for (let i = 0; i < n; i++) {
    const v = y[i];
    if (!Number.isFinite(v)) { flush(); pen = false; col = NaN; continue; }
    const c = Math.floor(pl + (x[i] - x0) * kx);
    if (c !== col) { flush(); col = c; fI = mnI = mxI = lI = i; mnV = mxV = v; continue; }
    if (v < mnV) { mnV = v; mnI = i; }
    if (v > mxV) { mxV = v; mxI = i; }
    lI = i;
  }
  flush();
  return d;
}

export default {
  id: 'f0-work',
  library: 'floor',
  version: '0.0.0',
  config: 'F0-work minimal decimation + SVG+ARIA floor',
  floor: true,
  available: () => ({ ok: true }),
  create(el, fix) {
    const w = el.clientWidth || 640, h = el.clientHeight || 360;
    const pl = 48, pt = 12, pw = w - 60, ph = h - 40;
    const x = fix.x ?? [], ys = fix.ys ?? [];
    const x0 = x.length ? x[0] : 0, x1 = x.length > 1 ? x[x.length - 1] : x0 + 1;
    let y0 = Infinity, y1 = -Infinity;
    for (let s = 0; s < ys.length; s++) {
      const col = ys[s];
      for (let i = 0; i < col.length; i++) {
        const v = col[i];
        if (v < y0) y0 = v;
        if (v > y1) y1 = v;
      }
    }
    if (!(y1 > y0)) { y0 = 0; y1 = 1; }
    const fig = document.createElement('figure');
    fig.setAttribute('role', 'figure');
    fig.setAttribute('aria-label', fix.title ?? 'Floor');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'application');
    const paths = [];
    for (let s = 0; s < ys.length; s++) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', encode(x, ys[s], x0, x1, y0, y1, pl, pt, pw, ph));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', COLORS[s % COLORS.length]);
      svg.appendChild(p);
      paths.push(p);
    }
    fig.appendChild(svg);
    el.appendChild(fig);
    let newest = x.length ? x[x.length - 1] : NaN;
    return {
      ready: Promise.resolve(),
      append(nx) { newest = nx; },
      zoom(lo, hi) {
        for (let s = 0; s < ys.length; s++) paths[s].setAttribute('d', encode(x, ys[s], lo, hi, y0, y1, pl, pt, pw, ph));
      },
      drawnNewestX: () => newest,
      describe: () => null,
      destroy() { fig.remove(); },
    };
  },
};
