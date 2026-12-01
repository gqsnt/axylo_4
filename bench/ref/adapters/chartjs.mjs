// Configuration follows https://www.chartjs.org/docs/latest/general/performance.html
import { PALETTE, INK, GRID, FONT, formatAxis, signals } from "./shared.mjs";
export function chartJsConfig(fix, tier) {
  const raw = tier === "raw";
  const polished = tier === "polished";
  const { kind } = fix;
  const donut = ["donut", "pie"].includes(kind);
  const bar = kind === "bar";
  const area = kind === "area";
  const line = kind === "line" || area;
  const numeric = !donut && !bar;

  if (kind === "radar") {
    return {
      type: "radar",
      data: {
        labels: fix.axylo.axes,
        datasets: fix.axylo.series.map(({ name, values }, i) => ({
          label: name,
          data: raw ? values.map((r) => ({ r })) : values,
          ...(polished && { borderColor: PALETTE[i], backgroundColor: PALETTE[i] + "38" }),
        })),
      },
      options:
        tier === "default"
          ? {}
          : {
              animation: false,
              ...(raw && {
                parsing: false,
                normalized: true,
                plugins: { legend: false, tooltip: false },
              }),
            },
    };
  }
  const datasets = donut
    ? [
        {
          data: fix.slices.map(({ value }) => value),
          ...((raw || polished) && { backgroundColor: PALETTE, borderWidth: polished ? 1.5 : 0 }),
          ...(polished && { borderColor: "#fff", borderRadius: 2 }),
        },
      ]
    : fix.ys.map((ys, i) => {
        const paint = PALETTE[i % PALETTE.length];
        const data = bar
          ? Array.from(ys, (y, x) => (raw ? { x, y } : y))
          : Array.from(fix.x.subarray(0, fix.count), (x, j) => ({ x, y: ys[j] }));
        if (kind === "bubble")
          for (let j = 0; j < data.length; j++) {
            const r = Math.sqrt(fix.axylo.series[0].size[j]);
            if (raw) data[j]._custom = r;
            else data[j].r = r;
          }
        return {
          label: fix.labels[i],
          data,
          ...(area && { fill: "origin" }),
          ...((raw || polished) && {
            borderColor: paint,
            backgroundColor: area ? paint + "38" : paint,
          }),
          ...(polished && line && { borderWidth: 2, pointRadius: 0, pointHoverRadius: 3 }),
          ...(polished &&
            bar && { borderRadius: { topLeft: 3.5, topRight: 3.5 }, borderSkipped: "bottom" }),
          ...(polished && kind === "scatter" && { pointRadius: 2 }),
        };
      });

  const axis = {
    border: { display: false },
    ticks: { color: INK, font: { family: FONT, size: 12 } },
  };
  const scales = donut
    ? undefined
    : {
        x: {
          ...(numeric && { type: "linear" }),
          ...(raw && { ticks: { sampleSize: 16, minRotation: 0, maxRotation: 0 } }),
          ...(polished && {
            ...axis,
            grid: { display: false },
            ticks: { ...axis.ticks, ...(numeric && { callback: formatAxis }), maxRotation: 0 },
          }),
        },
        y: {
          ...(raw && { ticks: { sampleSize: 16 } }),
          ...(polished && {
            ...axis,
            grid: { color: GRID },
            ticks: { ...axis.ticks, callback: formatAxis },
          }),
        },
      };

  const options = {
    ...(scales && { scales }),
    ...((raw || polished) && { animation: false }),
    ...(raw && {
      parsing: false,
      normalized: true,
      spanGaps: true,
      pointRadius: 0,
      indexAxis: "x",
      plugins: {
        legend: false,
        tooltip: false,
        ...(line && { decimation: { enabled: true, algorithm: "min-max" } }),
      },
    }),
    ...(polished && {
      ...(kind === "donut" && { cutout: "55%" }),
      interaction: {
        mode: line || bar ? "index" : "nearest",
        axis: line || bar ? "x" : "xy",
        intersect: !(line || bar),
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: { color: INK, font: { family: FONT, size: 12 }, boxWidth: 10, boxHeight: 10 },
        },
        tooltip: {
          backgroundColor: "#fff",
          bodyColor: INK,
          titleColor: INK,
          borderColor: GRID,
          borderWidth: 1,
          padding: 9,
          titleFont: { family: FONT },
          bodyFont: { family: FONT },
          callbacks: {
            title: (items) =>
              donut
                ? items[0]?.label
                : numeric
                  ? formatAxis(Number(items[0]?.parsed.x))
                  : items[0]?.label,
            label: (item) =>
              donut
                ? formatAxis(item.parsed)
                : `${item.dataset.label}: ${formatAxis(item.parsed.y)}`,
          },
        },
      },
    }),
  };
  // Scatter points are the data marks, so they need a radius even in the raw tier.
  if (raw && kind === "scatter") datasets[0].pointRadius = 2;
  const data = { datasets };
  if (bar) data.labels = fix.categories;
  if (donut) data.labels = fix.slices.map(({ label }) => label);
  return { type: kind === "donut" ? "doughnut" : area ? "line" : kind, data, options };
}

export function prepare({ Chart }, fix, tier, box) {
  const config = chartJsConfig(fix, tier);
  // One common ResizeObserver owns layout for all arms.
  Object.assign(config.options, { responsive: false, maintainAspectRatio: false });
  const signal = signals();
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
  return (host) => {
    const canvas = host.appendChild(document.createElement("canvas"));
    canvas.width = box.width;
    canvas.height = box.height;
    const chart = new Chart(canvas, config);
    return {
      signal,
      resize: (w, h) => chart.resize(w, h),
      dimensions: () => [chart.width, chart.height],
      bounds() {
        const b = canvas.getBoundingClientRect(),
          a = chart.chartArea;
        return { left: b.left + a.left, top: b.top + a.top, width: a.width, height: a.height };
      },
      zoom(lo, hi) {
        Object.assign(chart.options.scales.x, { min: lo, max: hi });
        chart.update("none");
      },
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append(offset) {
        chart.data.datasets.forEach(({ data }, i) => {
          const j = fix.count + offset - 1;
          data.shift();
          data.push({ x: fix.x[j], y: fix.ys[i][j] });
        });
        chart.update("none");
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
        tooltip: !!chart.tooltip?.options.enabled,
        animation: !!chart.options.animation,
        decimation: chart.options.plugins.decimation?.enabled ? "min-max" : "none",
      }),
      projection() {
        const b = canvas.getBoundingClientRect();
        return {
          color: chart.data.datasets[0].borderColor,
          x: (v) => b.left + chart.scales.x.getPixelForValue(v),
          y: (v) => b.top + chart.scales.y.getPixelForValue(v),
        };
      },
      drawn: () => chart.getDatasetMeta(0).data.length,
      destroy: () => chart.destroy(),
    };
  };
}
