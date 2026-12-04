// Hand-written SVG floor: the least work a browser can do to show the same marks.
// It has no scales, layout engine, interaction or abstraction, so it bounds how
// much of Axylo's cost is intrinsic to SVG rather than to the library.
import { signals } from "./shared.mjs";

export const floorKinds = [
  "line",
  "area",
  "bar",
  "scatter",
  "donut",
  "pie",
  "heatmap",
  "candlestick",
  "treemap",
  "sankey",
  "graph",
  "parallel",
];
const PAD = 24;
const n2 = (v) => Math.round(v * 10) / 10;

function extent(columns) {
  let lo = Infinity,
    hi = -Infinity;
  for (const c of columns)
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      if (v === v) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  return lo <= hi ? [lo, hi === lo ? lo + 1 : hi] : [0, 1];
}
const axes = (w, h) =>
  `<path d="M${PAD} ${PAD}V${h - PAD}H${w - PAD}" stroke="#9aa5b1" fill="none"/>`;

// Returns SVG markup so the floor can be checked in Node without a DOM.
export function floorMarkup(fix, width, height) {
  const w = width,
    h = height,
    iw = w - 2 * PAD,
    ih = h - 2 * PAD;
  const k = fix.kind;
  let body = "";
  if (k === "line" || k === "area" || k === "bar" || k === "scatter") {
    const ys = fix.ys,
      n = fix.count;
    const [lo, hi] = extent(k === "bar" ? [...ys, [0]] : ys);
    const sx = (i) => PAD + (n > 1 ? (i / (n - 1)) * iw : 0);
    const sy = (v) => PAD + ih - ((v - lo) / (hi - lo)) * ih;
    body += axes(w, h);
    if (k === "bar") {
      const bw = iw / n / ys.length;
      ys.forEach((y, j) => {
        let d = "";
        for (let i = 0; i < n; i++) {
          const x = PAD + (i / n) * iw + j * bw,
            top = sy(y[i]);
          d += `M${n2(x)} ${n2(sy(0))}V${n2(top)}h${n2(bw * 0.9)}V${n2(sy(0))}z`;
        }
        body += `<path d="${d}" fill="hsl(${j * 120} 60% 50%)"/>`;
      });
    } else if (k === "scatter") {
      let d = "";
      const y = ys[0];
      for (let i = 0; i < n; i++) if (y[i] === y[i]) d += `M${n2(sx(i))} ${n2(sy(y[i]))}h0`;
      body += `<path d="${d}" stroke="#2a6fdb" stroke-width="3" stroke-linecap="round"/>`;
    } else {
      // Dense series are decimated to one min/max pair per pixel column.
      ys.forEach((y, j) => {
        let d = "",
          pen = false;
        const step = Math.max(1, Math.floor(n / iw));
        for (let i = 0; i < n; i += step) {
          let a = y[i],
            b = y[i];
          for (let m = i + 1; m < i + step && m < n; m++) {
            if (y[m] < a) a = y[m];
            if (y[m] > b) b = y[m];
          }
          if (a !== a) {
            pen = false;
            continue;
          }
          d += (pen ? "L" : "M") + n2(sx(i)) + " " + n2(sy(a));
          if (b !== a) d += "L" + n2(sx(i)) + " " + n2(sy(b));
          pen = true;
        }
        const fill = k === "area" ? `hsl(${j * 120} 60% 50% / .3)` : "none";
        if (k === "area") d += `L${n2(sx(n - 1))} ${PAD + ih}L${PAD} ${PAD + ih}z`;
        body += `<path d="${d}" stroke="hsl(${j * 120} 60% 45%)" fill="${fill}"/>`;
      });
    }
  } else if (k === "donut" || k === "pie") {
    const total = fix.slices.reduce((s, x) => s + x.value, 0);
    const cx = w / 2,
      cy = h / 2,
      r = Math.min(iw, ih) / 2,
      r0 = k === "donut" ? r * 0.6 : 0;
    let a = -Math.PI / 2;
    fix.slices.forEach((s, i) => {
      const b = a + (s.value / total) * 2 * Math.PI,
        large = b - a > Math.PI ? 1 : 0;
      const p = (rr, t) => n2(cx + rr * Math.cos(t)) + " " + n2(cy + rr * Math.sin(t));
      body += `<path d="M${p(r, a)}A${r} ${r} 0 ${large} 1 ${p(r, b)}L${p(r0, b)}${r0 ? `A${r0} ${r0} 0 ${large} 0 ${p(r0, a)}` : ""}z" fill="hsl(${i * 45} 60% 55%)"/>`;
      a = b;
    });
  } else if (k === "candlestick") {
    const n = fix.candles.length;
    const [lo, hi] = extent([fix.axylo.low, fix.axylo.high]);
    const sy = (v) => n2(PAD + ih - ((v - lo) / (hi - lo)) * ih);
    let up = "",
      down = "";
    for (let i = 0; i < n; i++) {
      const [o, c, l, hh] = fix.candles[i],
        x = n2(PAD + ((i + 0.5) / n) * iw);
      const seg = `M${x} ${sy(hh)}V${sy(l)}`;
      if (c >= o) up += seg;
      else down += seg;
    }
    body += axes(w, h) + `<path d="${up}" stroke="#2a9d5c"/><path d="${down}" stroke="#d64545"/>`;
  } else if (
    k === "heatmap" ||
    k === "treemap" ||
    k === "graph" ||
    k === "sankey" ||
    k === "parallel"
  ) {
    body += genericMarks(fix, w, h);
  } else return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}

function genericMarks(fix, w, h) {
  const k = fix.kind,
    iw = w - 2 * PAD,
    ih = h - 2 * PAD;
  let body = "";
  if (k === "heatmap") {
    const cells = fix.cells ?? fix.axylo.values ?? [];
    const cols = fix.columns ?? 24,
      rows = Math.ceil((cells.length || 168) / cols);
    const vals = Array.from(cells, (c) => (typeof c === "number" ? c : (c?.value ?? 0)));
    const [lo, hi] = extent([vals]);
    for (let i = 0; i < (vals.length || 168); i++)
      body += `<rect x="${n2(PAD + (i % cols) * (iw / cols))}" y="${n2(PAD + Math.floor(i / cols) * (ih / rows))}" width="${n2(iw / cols)}" height="${n2(ih / rows)}" fill="hsl(210 70% ${n2(90 - 50 * (((vals[i] ?? 0) - lo) / (hi - lo)))}%)"/>`;
  } else if (k === "treemap") {
    // Slice-and-dice keeps the floor trivial; squarified layout is library work.
    const groups = fix.axylo.data.children;
    const total = groups.reduce((s, g) => s + g.children.reduce((t, c) => t + c.value, 0), 0);
    let x = PAD;
    for (const g of groups) {
      const gv = g.children.reduce((t, c) => t + c.value, 0),
        gw = (gv / total) * iw;
      let y = PAD;
      for (const c of g.children) {
        const ch = (c.value / gv) * ih;
        body += `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(gw)}" height="${n2(ch)}" fill="#7aa6d8" stroke="#fff"/>`;
        y += ch;
      }
      x += gw;
    }
  } else if (k === "graph") {
    const pos = new Map(
      fix.axylo.nodes.map((n) => [n.id, [n2(w / 2 + n.x * (iw / 2)), n2(h / 2 + n.y * (ih / 2))]]),
    );
    let d = "";
    for (const e of fix.axylo.edges)
      d += `M${pos.get(e.source).join(" ")}L${pos.get(e.target).join(" ")}`;
    body += `<path d="${d}" stroke="#b8c2cc"/>`;
    for (const [x, y] of pos.values()) body += `<circle cx="${x}" cy="${y}" r="4" fill="#2a6fdb"/>`;
  } else if (k === "sankey") {
    const nodes = fix.axylo.nodes,
      idx = new Map(nodes.map((n, i) => [n.id, i]));
    const at = (i) => [PAD + Math.floor(i / 4) * (iw / 2), PAD + (i % 4) * (ih / 4)];
    for (let i = 0; i < nodes.length; i++) {
      const [x, y] = at(i);
      body += `<rect x="${n2(Math.min(x, w - PAD - 8))}" y="${n2(y)}" width="8" height="${n2(ih / 5)}" fill="#4a5568"/>`;
    }
    for (const l of fix.axylo.links) {
      const [x0, y0] = at(idx.get(l.source)),
        [x1, y1] = at(idx.get(l.target)),
        m = (x0 + x1) / 2;
      body += `<path d="M${n2(x0 + 8)} ${n2(y0 + 10)}C${n2(m)} ${n2(y0 + 10)} ${n2(m)} ${n2(y1 + 10)} ${n2(x1)} ${n2(y1 + 10)}" stroke="#7aa6d8" stroke-opacity=".5" stroke-width="${l.value * 2}" fill="none"/>`;
    }
  } else if (k === "parallel") {
    const dims = fix.axylo.dimensions,
      ex = dims.map((d) => extent([d.values]));
    const sx = (j) => PAD + (j / (dims.length - 1)) * iw;
    let d = "";
    for (let i = 0; i < dims[0].values.length; i++)
      for (let j = 0; j < dims.length; j++)
        d +=
          (j ? "L" : "M") +
          n2(sx(j)) +
          " " +
          n2(PAD + ih - ((dims[j].values[i] - ex[j][0]) / (ex[j][1] - ex[j][0])) * ih);
    body += `<path d="${d}" stroke="#2a6fdb" stroke-opacity=".15" fill="none"/>`;
    for (let j = 0; j < dims.length; j++)
      body += `<path d="M${n2(sx(j))} ${PAD}V${h - PAD}" stroke="#4a5568"/>`;
  }
  return body;
}

export function prepare(_product, fix, _tier, box) {
  if (!floorKinds.includes(fix.kind))
    return { status: "out-of-scope", reason: "svg-floor has no " + fix.kind };
  return (host) => {
    const signal = signals();
    let size = [box.width, box.height],
      domain = [0, (fix.count ?? 1) - 1];
    const paint = () => {
      host.innerHTML = floorMarkup(fix, size[0], size[1]);
      signal.draw();
    };
    paint();
    signal.complete();
    return {
      signal,
      bounds: () => host.getBoundingClientRect(),
      dimensions: () => size,
      resize: (w, h) => {
        size = [w, h];
        paint();
      },
      domain: () => domain,
      zoom: (lo, hi) => {
        domain = [lo, hi];
        paint();
      },
      window: () => [0, (fix.count ?? 1) - 1],
      append: () => paint(),
      hoverState: () => null,
      projection: () => null,
      content: () => ({
        legendItems: 0,
        guideVisible: false,
        tooltipVisible: false,
        activeValues: 0,
        animation: false,
      }),
      destroy() {
        host.replaceChildren();
      },
    };
  };
}
