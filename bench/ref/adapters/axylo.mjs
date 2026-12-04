import "./crafted.css";
import { crosshair } from "axylo/features/crosshair";
import { tooltip } from "axylo/features/tooltip";
import { stream } from "axylo/features/stream";
import { zoom } from "axylo/features/zoom";
import {
  CRAFTED_DESIGN as design,
  UPLOT_STROKES,
  CHARTJS_PALETTE,
  ECHARTS_PALETTE,
} from "../spec/v3/design.mjs";
import { aligned, formatAxis, craftedSurface } from "./shared.mjs";
import { wrapHandle } from "./axylo-compat.mjs";
import {
  geometryWitness,
  pointSymbols,
  uplotInlineLegend,
  verticalGrid,
} from "./axylo-features.mjs";

const palettes = {
  "match-uplot": UPLOT_STROKES,
  "match-chartjs": CHARTJS_PALETTE,
  "match-echarts": ECHARTS_PALETTE,
  crafted: design.palette,
};

export function axyloOptions(fix, config, start = 0) {
  const { kind, axylo } = fix;
  const options = { ...axylo };
  delete options.label;
  const palette = palettes[config];
  const color = (i) => palette[i % palette.length];
  const sliding = fix.x?.length > fix.count;
  if (axylo.data?.series && (palette || sliding)) {
    options.data = {
      ...axylo.data,
      ...(sliding && { x: fix.x.subarray(start, start + fix.count) }),
      series: axylo.data.series.map((s, i) => ({
        ...s,
        ...(palette && { color: color(i) }),
        ...(sliding && { values: s.values.subarray(start, start + fix.count) }),
      })),
    };
  }
  if (!palette) return options;
  const cj = config === "match-chartjs",
    ec = config === "match-echarts",
    crafted = config === "crafted";
  if (axylo.series)
    options.series = axylo.series.map((s, i) => ({
      ...s,
      color: color(i),
      ...(kind === "scatter" && { radius: ec ? 5 : 3 }),
      ...(kind === "radar" && ec && { fillOpacity: 0 }),
    }));
  if (fix.slices) options.data = fix.slices.map((s, i) => ({ ...s, color: color(i) }));
  if (kind === "donut") options.innerRadiusRatio = 0.5;
  if (kind === "bar") options.mode = "grouped";
  if (kind === "radar") options.grid = "polygon";
  if (kind === "candlestick")
    Object.assign(
      options,
      ec
        ? { upColor: "#eb5454", downColor: "#47b262" }
        : { upColor: design.palette[1], downColor: design.palette[2] },
    );
  if (kind === "heatmap")
    options.color = { domain: [1, 40], stops: [ec ? "#d4dcf7" : design.grid, color(0)] };
  if (kind === "funnel") options.stages = axylo.stages.map((s, i) => ({ ...s, color: color(i) }));
  if (crafted && ["line", "area", "bar", "scatter", "bubble", "candlestick"].includes(kind)) {
    options.yFormat = formatAxis;
    if (kind !== "bar") options.xFormat = formatAxis;
  }
  if (cj && kind === "radar")
    options.series = options.series.map((s) => ({ ...s, fillOpacity: 0.5 }));
  return options;
}

export function prepare(product, fix, config, _box, workload = {}) {
  const options = axyloOptions(fix, config);
  return (host) => {
    const features = [];
    let cleanup = () => {};
    if (config !== "default") {
      const crafted = config === "crafted";
      const palette = palettes[config];
      const cleanSurface = crafted ? craftedSurface(host) : null;
      if (!crafted) host.classList.add("ref-" + config);
      palette.forEach((c, i) => host.style.setProperty("--axylo-series-" + (i + 1), c));
      cleanup = () => {
        cleanSurface?.();
        host.classList.remove("ref-" + config);
        palette.forEach((_, i) => host.style.removeProperty("--axylo-series-" + (i + 1)));
      };
      features.push(geometryWitness());
      if (
        !crafted &&
        (["line", "area", "scatter", "bubble"].includes(fix.kind) ||
          (config === "match-chartjs" && fix.kind === "bar"))
      )
        features.push(verticalGrid());
      if (config === "match-uplot")
        features.push(crosshair({ axis: "both", snap: false }), uplotInlineLegend());
      if (config === "match-chartjs")
        features.push(
          product.legend({ position: "top", align: "center" }),
          tooltip({ mode: "nearest", radius: 4 }),
        );
      if (
        (config === "match-chartjs" || config === "match-echarts") &&
        ["line", "area"].includes(fix.kind)
      )
        features.push(pointSymbols(config));
      if (crafted) {
        features.push(
          ...(aligned(fix.kind)
            ? product.interactive({ tooltip: { mode: "x" }, crosshair: { axis: "x", snap: true } })
            : [tooltip({ mode: "nearest" })]),
          product.legend(design.legend),
        );
        if (workload.operation === "stream") features.push(stream({ keep: fix.count }));
        if (workload.operation === "zoom") features.push(zoom());
      }
    }
    const chart = features.length
      ? product[fix.kind](host, options, { features })
      : product[fix.kind](host, options);
    if (chart.stream && config === "crafted" && workload.operation === "stream")
      chart.stream.appendBatch(
        options.data.x,
        options.data.series.map((s) => s.values),
      );
    return wrapHandle(chart, host, fix, options, (i) => axyloOptions(fix, config, i), cleanup);
  };
}
