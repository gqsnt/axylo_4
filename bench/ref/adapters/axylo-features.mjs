import { UPLOT_STROKES } from "../spec/v3/design.mjs";

const svgNamespace = "http://www.w3.org/2000/svg";

function setAttribute(node, name, value) {
  if (node.getAttribute(name) === value) return;
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
}

// A capability reads the current committed scales, including fast zoom and stream commits.
export function geometryWitness() {
  return {
    id: "refGeometry",
    setup(host) {
      return { capability: () => host.geometry?.() };
    },
  };
}

const legendNumber = new Intl.NumberFormat();

export function uplotInlineLegend() {
  return {
    id: "inlineLegend",
    setup(host) {
      const { svg, figure } = host;
      const doc = host.element.ownerDocument;
      const row = doc.createElement("div");
      row.className = "ref-inline-legend";
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", "Legend");
      const xCell = doc.createElement("span");
      const xValue = doc.createTextNode("x: --");
      xCell.append(xValue);
      row.append(xCell);
      let index = null,
        hiddenCount = 0;
      const cells = host.options().data.series.map((s, i) => {
        const button = doc.createElement("button"),
          value = doc.createTextNode("--"),
          span = doc.createElement("span");
        button.type = "button";
        button.setAttribute("aria-pressed", "true");
        button.style.setProperty("--swatch", s.color ?? UPLOT_STROKES[i % UPLOT_STROKES.length]);
        button.textContent = s.name + ": ";
        span.append(value);
        button.append(span);
        row.append(button);
        const cell = { button, value, visible: true, toggle };
        function toggle() {
          cell.visible = !cell.visible;
          hiddenCount += cell.visible ? -1 : 1;
          button.setAttribute("aria-pressed", String(cell.visible));
          refreshMarks(i);
          show(index);
        }
        button.addEventListener("click", toggle);
        return cell;
      });
      function refreshMarks(toggled) {
        function visit(mark) {
          const series = mark.getAttribute("data-series");
          if (series === null) {
            for (const child of mark.children) visit(child);
            return;
          }
          const i = Number(series);
          const cell = cells[i];
          if (cell && (i === toggled || !cell.visible)) {
            const display = cell.visible ? "" : "none";
            if (mark.style.display !== display) mark.style.display = display;
          }
        }
        // Drivers can replace marks while a series is hidden. Tagged groups cover their descendants.
        const group = svg.querySelector(".axylo-series");
        for (const mark of group?.children ?? []) visit(mark);
      }
      function show(i) {
        if (i == null && index == null) return;
        index = i;
        const { x, series } = host.options().data;
        const xText = "x: " + (i == null ? "--" : legendNumber.format(x[i]));
        if (xValue.data !== xText) xValue.data = xText;
        cells.forEach((c, j) => {
          const text = i == null || !c.visible ? "--" : legendNumber.format(series[j].values[i]);
          if (c.value.data !== text) c.value.data = text;
        });
      }
      function move(e) {
        const box = svg.getBoundingClientRect(),
          plot = host.geometry()?.plot;
        const px = e.clientX - box.left,
          py = e.clientY - box.top;
        if (
          !plot ||
          px < plot.left ||
          py < plot.top ||
          px > plot.left + plot.width ||
          py > plot.top + plot.height
        )
          return leave();
        const hit = host.lookup()?.hit(px, py, "x");
        show(hit ? hit.index % host.options().data.x.length : null);
      }
      function leave() {
        show(null);
      }
      figure.append(row);
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerleave", leave);
      const off = host.chart.on("render", () => {
        if (hiddenCount) refreshMarks();
        leave();
      });
      return {
        capability: {
          values: () =>
            index == null ? [] : cells.filter((c) => c.visible).map((c) => c.value.data),
          x: () => (index == null ? null : host.options().data.x[index]),
        },
        cleanup() {
          off();
          svg.removeEventListener("pointermove", move);
          svg.removeEventListener("pointerleave", leave);
          cells.forEach((c) => c.button.removeEventListener("click", c.toggle));
          row.remove();
        },
      };
    },
  };
}

function symbolPath(source, deduplicate) {
  const pixels = deduplicate ? new Map() : null;
  let d = "";
  // The drivers emit absolute M/L pairs, including a new M for each run across a gap.
  for (let start = 1; start < source.length;) {
    const comma = source.indexOf(",", start);
    if (comma < 0) break;
    let end = comma + 1;
    while (end < source.length && source[end] !== "M" && source[end] !== "L") end++;
    const x = Number(source.slice(start, comma));
    const y = Number(source.slice(comma + 1, end));
    start = end + 1;
    if (pixels) {
      const px = Math.round(x);
      const py = Math.round(y);
      let column = pixels.get(px);
      if (!column) pixels.set(px, (column = new Set()));
      if (column.has(py)) continue;
      column.add(py);
    }
    d += `M${x - 3},${y}a3,3 0 1,0 6,0a3,3 0 1,0 -6,0Z`;
  }
  return d;
}

export function pointSymbols(peer) {
  return {
    id: "pointSymbols",
    setup(host) {
      const doc = host.element.ownerDocument;
      const group = doc.createElementNS(svgNamespace, "g");
      group.setAttribute("class", "axylo-point-symbols");
      group.setAttribute("pointer-events", "none");
      const layers = new Map();
      function paint() {
        const svg = host.svg;
        const marks = svg.querySelector(".axylo-series");
        const clip = marks?.getAttribute("clip-path");
        const active = new Set();
        const { x, series } = host.options().data;
        // Both peer palettes are opaque. Preserve every emitted vertex in smaller fixtures.
        const deduplicate = x.length >= 10_000;
        if (clip) {
          for (const mark of marks.children) {
            const id = mark.getAttribute("data-series");
            const entry = id === null ? null : series[Number(id)];
            if (!entry) continue;
            const line =
              mark.getAttribute("class") === "axylo-line"
                ? mark
                : mark.querySelector(".axylo-area-line");
            if (!line) continue;
            active.add(id);
            let layer = layers.get(id);
            if (!layer) {
              const path = doc.createElementNS(svgNamespace, "path");
              path.setAttribute("class", "axylo-symbol-layer");
              path.setAttribute("data-series", id);
              path.setAttribute("stroke-width", "1");
              path.setAttribute("fill-opacity", "1");
              group.append(path);
              layers.set(id, (layer = { path }));
            }
            const source = line.getAttribute("d") ?? "";
            if (source !== layer.source || deduplicate !== layer.deduplicate) {
              layer.path.setAttribute("d", symbolPath(source, deduplicate));
              layer.source = source;
              layer.deduplicate = deduplicate;
            }
            setAttribute(layer.path, "fill", peer === "match-echarts" ? "#fff" : entry.color);
            setAttribute(layer.path, "stroke", entry.color);
            setAttribute(layer.path, "display", mark.getAttribute("display"));
          }
        }
        for (const [id, layer] of layers) {
          if (active.has(id)) continue;
          layer.path.remove();
          layers.delete(id);
        }
        if (!layers.size) {
          group.remove();
          return;
        }
        setAttribute(group, "clip-path", clip);
        // The overlay survives frame trimming and keeps guides above the symbols.
        const overlay = host.overlay?.();
        const parent = overlay ?? svg;
        if (group.parentNode !== parent) parent.insertBefore(group, overlay?.firstChild ?? null);
      }
      const off = host.chart.on("render", paint);
      return () => {
        off();
        group.remove();
      };
    },
  };
}

// The Cartesian driver supplies horizontal grid lines. Match the peer's vertical
// grid at the actual rendered X ticks, including translated ticks after a view change.
export function verticalGrid() {
  return {
    id: "verticalGrid",
    setup(host) {
      let path;
      function paint() {
        const axis = host.svg.querySelector(".axylo-x"),
          plot = host.geometry()?.plot,
          grid = host.svg.querySelector(".axylo-grid");
        if (!axis || !plot || !grid) {
          path?.remove();
          return;
        }
        if (!path) {
          path = host.element.ownerDocument.createElementNS(svgNamespace, "path");
          path.setAttribute("stroke", "var(--axylo-grid)");
          path.setAttribute("fill", "none");
          path.setAttribute("pointer-events", "none");
        }
        let d = "";
        for (const tick of axis.children) {
          if (tick.getAttribute("class") === "axylo-axis-title") continue;
          const x = tick.getAttribute("x");
          if (x != null) d += "M" + x + "," + plot.top + "v" + plot.height;
        }
        setAttribute(path, "d", d);
        setAttribute(path, "transform", axis.getAttribute("transform"));
        if (path.parentNode !== grid) grid.append(path);
      }
      const off = host.chart.on("render", paint);
      return () => {
        off();
        path?.remove();
      };
    },
  };
}
