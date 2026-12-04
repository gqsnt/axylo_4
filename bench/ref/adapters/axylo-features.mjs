import { UPLOT_STROKES } from "../spec/v3/design.mjs";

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
      row.append(xCell);
      let index = null;
      const cells = host.options().data.series.map((s, i) => {
        const button = doc.createElement("button"),
          value = doc.createElement("span");
        button.type = "button";
        button.setAttribute("aria-pressed", "true");
        button.style.setProperty("--swatch", s.color ?? UPLOT_STROKES[i % UPLOT_STROKES.length]);
        button.textContent = s.name + ": ";
        button.append(value);
        row.append(button);
        const toggle = () => {
          button.setAttribute(
            "aria-pressed",
            String(button.getAttribute("aria-pressed") !== "true"),
          );
          refreshMarks();
          show(index);
        };
        button.addEventListener("click", toggle);
        return { button, value, toggle };
      });
      const visible = (c) => c.button.getAttribute("aria-pressed") === "true";
      function refreshMarks() {
        for (const mark of svg.querySelectorAll(".axylo-series [data-series]")) {
          const cell = cells[Number(mark.getAttribute("data-series"))];
          if (cell) mark.style.display = visible(cell) ? "" : "none";
        }
      }
      function show(i) {
        index = i;
        const { x, series } = host.options().data;
        xCell.textContent = "x: " + (i == null ? "--" : legendNumber.format(x[i]));
        cells.forEach((c, j) => {
          c.value.textContent =
            i == null || !visible(c) ? "--" : legendNumber.format(series[j].values[i]);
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
      leave();
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerleave", leave);
      const off = host.chart.on("render", () => {
        refreshMarks();
        leave();
      });
      return {
        capability: {
          values: () =>
            index == null ? [] : cells.filter(visible).map((c) => c.value.textContent),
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

// The public line and area options do not expose a point symbol. SVG markers follow the
// rendered path, inherit the series visibility and clip, and cost no DOM node per vertex.
let markerId = 0;
export function pointSymbols(peer) {
  return {
    id: "pointSymbols",
    setup(host) {
      const ids = host.options().data.series.map(() => "ref-point-" + ++markerId);
      const ns = "http://www.w3.org/2000/svg";
      const doc = host.element.ownerDocument;
      function paint() {
        const svg = host.svg;
        const paths = svg.querySelectorAll(".axylo-line,.axylo-area-line");
        if (!paths.length) return;
        const defs = svg.querySelector("defs");
        if (!defs) return;
        paths.forEach((path, i) => {
          if (!ids[i]) return;
          if (!doc.getElementById(ids[i])) {
            const marker = doc.createElementNS(ns, "marker");
            marker.setAttribute("id", ids[i]);
            marker.setAttribute("markerUnits", "userSpaceOnUse");
            for (const [k, v] of Object.entries({
              markerWidth: 8,
              markerHeight: 8,
              refX: 4,
              refY: 4,
            }))
              marker.setAttribute(k, String(v));
            const dot = doc.createElementNS(ns, "circle"),
              color = host.options().data.series[i].color;
            dot.setAttribute("cx", "4");
            dot.setAttribute("cy", "4");
            dot.setAttribute("r", "3");
            dot.setAttribute("fill", peer === "match-echarts" ? "#fff" : color);
            dot.setAttribute("stroke", color);
            marker.append(dot);
            defs.append(marker);
          }
          for (const pos of ["start", "mid", "end"])
            path.setAttribute("marker-" + pos, "url(#" + ids[i] + ")");
        });
      }
      return host.chart.on("render", paint);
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
          plot = host.geometry()?.plot;
        if (!axis || !plot) return;
        path ??= host.element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
        const grid = host.svg.querySelector(".axylo-grid");
        if (!grid) return;
        if (path.parentNode !== grid) grid.append(path);
        const ticks = axis.querySelectorAll("text");
        let d = "";
        for (const tick of ticks) {
          if (tick.getAttribute("class") === "axylo-axis-title") continue;
          const x = tick.getAttribute("x");
          if (x != null) d += "M" + x + "," + plot.top + "v" + plot.height;
        }
        path.setAttribute("d", d);
        path.setAttribute("stroke", "var(--axylo-grid)");
        path.setAttribute("fill", "none");
        path.setAttribute("pointer-events", "none");
        const transform = axis.getAttribute("transform");
        if (transform) path.setAttribute("transform", transform);
        else path.removeAttribute("transform");
      }
      const off = host.chart.on("render", paint);
      return () => {
        off();
        path?.remove();
      };
    },
  };
}
