import "./crafted.css";
import { CRAFTED_DESIGN as design } from "../spec/v3/design.mjs";
import { aligned, formatAxis, signals, readoutCard, craftedSurface } from "./shared.mjs";

export function chartJsConfig(fix, config) {
  const { kind } = fix;
  const crafted = config === "crafted";
  const slices = !!fix.slices,
    radar = kind === "radar",
    bar = kind === "bar";
  const line = kind === "line" || kind === "area";
  const colors = design.palette;
  let datasets, labels;
  if (slices) {
    labels = fix.slices.map((s) => s.label);
    datasets = [
      { data: fix.slices.map((s) => s.value), ...(crafted && { backgroundColor: [...colors] }) },
    ];
  } else if (radar) {
    labels = fix.axylo.axes;
    datasets = fix.axylo.series.map(({ name, values }, i) => ({
      label: name,
      data: values,
      ...(crafted && {
        borderColor: colors[i],
        backgroundColor: colors[i] + "38",
        pointRadius: 0,
        borderWidth: design.lineWidth,
      }),
    }));
  } else {
    labels = fix.categories;
    datasets = fix.ys.map((ys, i) => {
      const color = colors[i % colors.length];
      const data = bar
        ? Array.from(ys)
        : Array.from(fix.x.subarray(0, fix.count), (x, j) =>
            kind === "bubble"
              ? { x, y: ys[j], r: Math.sqrt(fix.axylo.series[i].size[j]) }
              : { x, y: ys[j] },
          );
      return {
        label: fix.labels[i],
        data,
        ...(kind === "area" && { fill: "origin" }),
        ...(crafted && {
          borderColor: color,
          backgroundColor: kind === "area" ? color + "38" : color,
          ...(line && { pointRadius: 0, borderWidth: design.lineWidth }),
        }),
      };
    });
  }
  const options = line ? { scales: { x: { type: "linear" } } } : {};
  if (crafted) {
    const font = { family: design.fontFamily, size: design.axisFontSize };
    Object.assign(options, {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      font,
      color: design.ink,
      interaction: aligned(kind)
        ? { mode: "index", axis: "x", intersect: false }
        : { mode: "nearest", intersect: true },
      plugins: {
        legend: {
          position: "bottom",
          align: "center",
          labels: { color: design.ink, font, boxWidth: 10, boxHeight: 10 },
        },
        tooltip: { enabled: false },
      },
    });
    if (!radar && !slices) {
      const axis = {
        border: { display: false },
        ticks: { color: design.axis, font, callback: formatAxis },
      };
      options.scales = {
        x: {
          ...axis,
          ...(!bar && { type: "linear" }),
          grid: { display: false },
          ...(bar && { ticks: { color: design.axis, font } }),
        },
        y: { ...axis, grid: { color: design.grid, lineWidth: 1 } },
      };
    }
  }
  return {
    type: kind === "donut" ? "doughnut" : kind === "area" ? "line" : kind,
    data: { ...(labels && { labels }), datasets },
    options,
  };
}

export function prepare({ Chart }, fix, configName, box) {
  const config = chartJsConfig(fix, configName);
  return (host) => {
    const signal = signals();
    const crafted = configName === "crafted";
    const cleanup = crafted ? craftedSurface(host) : null;
    const card = crafted ? readoutCard(host) : null;
    let guideX = null;
    const canvas = host.appendChild(host.ownerDocument.createElement("canvas"));
    canvas.width = box.width;
    canvas.height = box.height;
    canvas.style.maxHeight = "100%";
    if (card)
      config.options.plugins.tooltip.external = ({ tooltip }) => {
        if (!tooltip.opacity || !tooltip.dataPoints?.length) return card.hide();
        const items = tooltip.dataPoints;
        const title = tooltip.title?.join(" ") || items[0].label;
        const rows = items.map((i) =>
          [i.dataset.label, i.formattedValue].filter(Boolean).join("  "),
        );
        card.show(tooltip.caretX, tooltip.caretY, title, rows);
      };
    config.plugins = [
      {
        id: "refRender",
        afterDraw(chart) {
          const meta = chart.getDatasetMeta(0);
          const el = meta.data[Math.floor(meta.data.length / 2)];
          const witness =
            el &&
            !el.skip &&
            (el.hasValue?.() ?? true) &&
            (el.circumference === undefined || el.circumference > 0) &&
            (el.width === undefined || (el.width > 0 && el.y !== el.base));
          signal.draw(Boolean(witness));
        },
        afterRender() {
          signal.complete();
          signal.unwitnessed();
        },
      },
    ];
    if (crafted && aligned(fix.kind))
      config.plugins.push({
        id: "refVerticalGuide",
        afterDatasetsDraw(chart) {
          guideX = chart.getActiveElements()[0]?.element.x ?? null;
          if (guideX == null) return;
          const { ctx, chartArea } = chart;
          ctx.save();
          ctx.strokeStyle = design.muted;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(guideX, chartArea.top);
          ctx.lineTo(guideX, chartArea.bottom);
          ctx.stroke();
          ctx.restore();
        },
      });
    const chart = new Chart(canvas, config);
    return {
      signal,
      resize(w, h) {
        // The driver requests both dimensions independently, including mixed radial charts.
        chart.options.maintainAspectRatio = false;
        chart.resize(w, h);
      },
      dimensions: () => [chart.width, chart.height],
      bounds() {
        const b = canvas.getBoundingClientRect(),
          a = chart.chartArea;
        return { left: b.left + a.left, top: b.top + a.top, width: a.width, height: a.height };
      },
      zoom(lo, hi) {
        Object.assign(chart.options.scales.x, { min: lo, max: hi });
        chart.update();
      },
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append(offset) {
        chart.data.datasets.forEach(({ data }, i) => {
          const j = fix.count + offset - 1;
          data.shift();
          data.push({ x: fix.x[j], y: fix.ys[i][j] });
        });
        chart.update();
      },
      window() {
        const data = chart.data.datasets[0].data;
        return [data.length, data.at(-1).x];
      },
      hoverState: () =>
        chart.getActiveElements().map(({ datasetIndex, index }) => [datasetIndex, index]),
      content: () => ({
        axes: Object.keys(chart.scales).length,
        ticks: Object.values(chart.scales).map((s) => s.ticks.length),
        legend: !!chart.legend?.options.display,
        grid: Object.values(chart.scales).map((s) => s.options.grid.display),
        legendItems: chart.legend?.legendItems?.length ?? 0,
        tooltip: !!(card || chart.tooltip?.options.enabled),
        tooltipVisible: card ? card.visible() : (chart.tooltip?.opacity ?? 0) > 0,
        activeValues: chart.tooltip?.opacity ? chart.tooltip.dataPoints.length : 0,
        guideVisible: guideX !== null,
        animation: !!chart.options.animation,
        decimation: chart.options.plugins.decimation?.enabled ? "min-max" : "none",
      }),
      projection() {
        if (!chart.scales.x || !chart.scales.y) return null;
        const b = canvas.getBoundingClientRect();
        return {
          color: chart.data.datasets[0].borderColor,
          x: (v) => b.left + chart.scales.x.getPixelForValue(v),
          y: (v) => b.top + chart.scales.y.getPixelForValue(v),
        };
      },
      drawn: () => chart.getDatasetMeta(0).data.length,
      destroy() {
        chart.destroy();
        canvas.remove();
        card?.destroy();
        cleanup?.();
      },
    };
  };
}
