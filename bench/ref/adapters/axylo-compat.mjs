import { signals } from "./shared.mjs";

// Availability comes from the built revision. A declared but broken export is a build error.
export function requirements(manifest, tier, kinds) {
  const paths = [
    "./style.css",
    ...(tier === "default" ? ["."] : kinds.map((k) => "./charts/" + k)),
    "./features/crosshair",
    "./features/tooltip",
    "./features/stream",
    "./features/zoom",
    ...(tier === "polished" || tier === "crafted" || tier.startsWith("match-")
      ? ["./features/interactive", "./features/chrome"]
      : []),
  ];
  const missing = paths.filter((key) => !Object.hasOwn(manifest.exports, key));
  return missing.length
    ? { status: "not-in-rev", reason: "Missing public exports " + missing.join(", ") }
    : { status: "ok", reason: null };
}

export function wrapHandle(chart, host, fix, config, windowOptions, cleanup = () => {}) {
  if (
    !chart.ready?.then ||
    ["update", "on", "resize", "diagnostics", "destroy"].some((k) => typeof chart[k] !== "function")
  ) {
    chart.destroy?.();
    cleanup();
    throw new Error("Incompatible public Axylo chart handle");
  }
  const signal = signals();
  let hovered = null;
  let renders = 0;
  const offHover = chart.on("hover", (detail) => {
    hovered = detail?.index ?? detail?.pointIndex ?? (detail ? true : null);
  });
  const off = chart.on("render", () => {
    renders++;
    signal.draw();
  });
  function check() {
    const d = chart.diagnostics().find((d) => d.severity === "error");
    if (d) throw new Error("Axylo rejected fixture: " + d.code + " " + (d.field ?? ""));
  }
  const ready = chart.ready.then(() => {
    check();
    signal.draw();
    signal.complete();
  });
  const svg = () => host.querySelector(".axylo-stage > svg") ?? host.querySelector("svg");
  function summary() {
    const figure = host.querySelector("figure");
    const text =
      host.ownerDocument.getElementById(figure?.getAttribute("aria-describedby"))?.textContent ??
      "";
    const m = text.match(/(\d+) points each, x from (.+?) to (.+?), y from (.+?) to (.+?)\.$/);
    if (!m) throw new Error("Missing committed line domain in accessible summary");
    return m.slice(1).map((v) => Number(v.replaceAll(",", "")));
  }
  const geometry = () => chart.refGeometry?.();
  const chromeHeight = () => {
    const figure = host.querySelector("figure"),
      stage = host.querySelector(".axylo-stage");
    return figure && stage ? figure.clientHeight - stage.clientHeight : 0;
  };
  function hoverWitness() {
    const tip = host.querySelector(".axylo-tooltip, [role=tooltip]");
    const visible =
      !!tip &&
      !tip.hidden &&
      tip.getAttribute("aria-hidden") !== "true" &&
      (tip.textContent?.trim().length ?? 0) > 0;
    const rows = visible ? tip.querySelectorAll(".axylo-tip-row:not([hidden])").length : 0;
    const shown = (el) => !!el && !el.hidden && el.getAttribute("display") !== "none";
    const scrub = host.querySelector(".axylo-scrub");
    const scrubGuide = shown(scrub) && shown(scrub?.querySelector(".axylo-scrub-guide")) ? 1 : 0;
    const crossGuides = [...host.querySelectorAll("line.axylo-crosshair")].filter(shown).length;
    return {
      index: hovered,
      tooltipVisible: visible,
      tooltipRows: rows,
      activeValues: chart.inlineLegend?.values().length ?? (visible ? rows || 1 : 0),
      guides: scrubGuide + crossGuides,
    };
  }
  return {
    signal,
    ready,
    check,
    resize: (w, h) => chart.resize(w, h - chromeHeight()),
    dimensions() {
      const v = svg().viewBox.baseVal;
      return [v.width, v.height + chromeHeight()];
    },
    bounds() {
      const s = svg(),
        r = s.getBoundingClientRect(),
        c = s.querySelector("clipPath rect");
      const p = geometry()?.plot;
      if (p) return { left: r.left + p.left, top: r.top + p.top, width: p.width, height: p.height };
      if (!c) return r;
      return {
        left: r.left + Number(c.getAttribute("x")),
        top: r.top + Number(c.getAttribute("y")),
        width: Number(c.getAttribute("width")),
        height: Number(c.getAttribute("height")),
      };
    },
    zoom(lo, hi) {
      if (chart.zoom) chart.zoom.setDomain([lo, hi]);
      else chart.update({ ...config, xDomain: [lo, hi] });
    },
    append(i) {
      if (!chart.stream) return chart.update(windowOptions(i));
      const j = fix.count + i - 1;
      chart.stream.append(fix.x[j], ...fix.ys.map((col) => col[j]));
    },
    signature: () => svg()?.querySelector(".axylo-series path")?.getAttribute("d"),
    domain: () => geometry()?.xDomain ?? summary().slice(1, 3),
    window() {
      if (chart.stream) return [chart.stream.length(), geometry().xDomain[1]];
      const [count, , last] = summary();
      return [count, last];
    },
    hoverState: () => (chart.inlineLegend ? chart.inlineLegend.values() : hovered),
    renderCount: () => renders,
    hoverWitness,
    content: () => ({
      axes: host.querySelectorAll(".axylo-x,.axylo-y").length,
      ticks: ["x", "y"].map((k) => host.querySelectorAll(".axylo-" + k + " text").length),
      grid: !!host.querySelector(".axylo-grid"),
      legend: !!host.querySelector(".axylo-legend:not([hidden]),.ref-inline-legend"),
      legendItems: host.querySelectorAll(
        ".axylo-legend:not([hidden]) .axylo-legend-item,.ref-inline-legend button",
      ).length,
      ...(chart.inlineLegend && {
        guideVisible: hoverWitness().guides > 0,
        legendX: chart.inlineLegend.x(),
        legendValues: chart.inlineLegend.values(),
        activeValues: chart.inlineLegend.values().length,
      }),
      tooltip: !!host.querySelector(".axylo-tooltip, [role=tooltip]"),
      // Entrance motion is opt-in and the adapter never registers that feature.
      animation: false,
      decimation: "revision driver",
    }),
    projection() {
      const s = svg(),
        c = s.querySelector("clipPath rect"),
        line = s.querySelector(".axylo-series path");
      if (!c || !line) return null;
      const g = geometry();
      if (!g?.xDomain && fix.kind !== "line") return null;
      const domains = g?.xDomain && g?.yDomain ? [...g.xDomain, ...g.yDomain] : summary().slice(1);
      const [xmin, xmax, ymin, ymax] = domains;
      const plot = this.bounds();
      return {
        color: host.ownerDocument.defaultView.getComputedStyle(line).stroke,
        x: (v) => plot.left + ((v - xmin) * plot.width) / (xmax - xmin),
        y: (v) => plot.top + ((ymax - v) * plot.height) / (ymax - ymin),
      };
    },
    destroy() {
      offHover();
      off();
      chart.destroy();
      cleanup();
    },
  };
}
