import { signals } from "./shared.mjs";

// Availability comes from the built revision. A declared but broken export is a build error.
export function requirements(manifest, tier, kinds) {
  const paths = [
    "./style.css",
    ...(tier === "default" ? ["."] : kinds.map((k) => "./charts/" + k)),
    ...(tier === "polished" ? ["./features/interactive", "./features/chrome"] : []),
  ];
  const missing = paths.filter((key) => !Object.hasOwn(manifest.exports, key));
  return missing.length
    ? { status: "not-in-rev", reason: "Missing public exports " + missing.join(", ") }
    : { status: "ok", reason: null };
}

export function wrapHandle(chart, host, fix, config, windowOptions) {
  if (
    !chart.ready?.then ||
    ["update", "on", "resize", "diagnostics", "destroy"].some((k) => typeof chart[k] !== "function")
  ) {
    chart.destroy?.();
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
    const m = text.match(/(\d+) points each, x from (.+?) to (.+?), y from /);
    if (!m) throw new Error("Missing committed line domain in accessible summary");
    return m.slice(1).map((v) => Number(v.replaceAll(",", "")));
  }
  return {
    signal,
    ready,
    check,
    resize: (w, h) => chart.resize(w, h),
    dimensions: () => {
      const v = svg().viewBox.baseVal;
      return [v.width, v.height];
    },
    bounds() {
      const s = svg(),
        r = s.getBoundingClientRect(),
        c = s.querySelector("clipPath rect");
      if (!c) return r;
      return {
        left: r.left + Number(c.getAttribute("x")),
        top: r.top + Number(c.getAttribute("y")),
        width: Number(c.getAttribute("width")),
        height: Number(c.getAttribute("height")),
      };
    },
    zoom: (lo, hi) => chart.update({ ...config, xDomain: [lo, hi] }),
    append: (i) => chart.update(windowOptions(i)),
    signature: () => svg()?.querySelector(".axylo-series path")?.getAttribute("d"),
    domain: () => summary().slice(1),
    window: () => {
      const [count, , last] = summary();
      return [count, last];
    },
    hoverState: () => hovered,
    renderCount: () => renders,
    hoverWitness: () => {
      const tip = host.querySelector(".axylo-tooltip, [role=tooltip]");
      const visible = !!tip && !tip.hidden && tip.getAttribute("aria-hidden") !== "true" && (tip.textContent?.trim().length ?? 0) > 0;
      const rows = tip ? tip.querySelectorAll(".axylo-tip-row").length : 0;
      const shown = (el) => !!el && !el.hidden && el.getAttribute("display") !== "none";
      const scrub = host.querySelector(".axylo-scrub");
      const scrubGuide = shown(scrub) && shown(scrub?.querySelector(".axylo-scrub-guide")) ? 1 : 0;
      const crossGuides = [...host.querySelectorAll("line.axylo-crosshair")].filter(shown).length;
      return { index: hovered, tooltipVisible: visible, tooltipRows: rows, guides: scrubGuide + crossGuides };
    },
    content: () => ({
      axes: host.querySelectorAll(".axylo-x,.axylo-y").length,
      ticks: ["x", "y"].map((k) => host.querySelectorAll(".axylo-" + k + " text").length),
      grid: !!host.querySelector(".axylo-grid"),
      legend: !!host.querySelector(".axylo-legend"),
      legendItems: host.querySelectorAll(".axylo-legend button").length,
      tooltip: !!host.querySelector(".axylo-tooltip, [role=tooltip]"),
      animation: "revision default",
      decimation: "revision driver",
    }),
    projection() {
      const s = svg(),
        b = s.getBoundingClientRect(),
        c = s.querySelector("clipPath rect"),
        line = s.querySelector(".axylo-series path");
      if (!c || !line) return null;
      const t = [...s.querySelectorAll(".axylo-y text")].filter((el) =>
        Number.isFinite(Number(el.textContent)),
      );
      if (t.length < 2) return null;
      const a = t[0],
        z = t.at(-1),
        v = Number(a.textContent),
        span = Number(z.textContent) - v;
      if (!span) return null;
      const y0 = Number(a.getAttribute("y")) - 4,
        dy = Number(z.getAttribute("y")) - 4 - y0;
      return {
        color: getComputedStyle(line).stroke,
        x: (v) =>
          b.left +
          Number(c.getAttribute("x")) +
          (v * Number(c.getAttribute("width"))) / (fix.count - 1),
        y: (value) => b.top + y0 + ((value - v) * dy) / span,
      };
    },
    destroy() {
      offHover();
      off();
      chart.destroy();
    },
  };
}
