import "./crafted.css";
import { UPLOT_STROKES, CRAFTED_DESIGN as design } from "../spec/v3/design.mjs";
import { formatAxis, signals, readoutCard, craftedSurface } from "./shared.mjs";

export function uplotOptions(fix, config, box) {
  const crafted = config === "crafted";
  const palette = crafted ? design.palette : UPLOT_STROKES;
  return {
    ...box,
    scales: { x: { time: false } },
    series: [
      {},
      ...fix.labels.map((label, i) => ({
        label,
        stroke: palette[i % palette.length],
        ...(crafted && { width: design.lineWidth, points: { show: false } }),
      })),
    ],
    ...(crafted && {
      axes: [false, true].map((show) => ({
        stroke: design.axis,
        font: design.axisFontSize + "px " + design.fontFamily,
        values: (_, splits) => splits.map(formatAxis),
        grid: { show, stroke: design.grid, width: 1 },
        ticks: { show: false },
      })),
      cursor: {
        y: false,
        move(u, left, top) {
          return left < 0 || top < 0
            ? [left, top]
            : [u.valToPos(u.data[0][u.posToIdx(left)], "x"), top];
        },
      },
      legend: { live: false },
    }),
  };
}

export function prepare({ UPlot }, fix, config, box) {
  const crafted = config === "crafted";
  const options = uplotOptions(fix, config, box);
  // uPlot's line paths break on null. Keep the finite columns borrowed.
  const cols = [
    fix.x,
    ...fix.ys.map((col) =>
      col.every(Number.isFinite) ? col : Array.from(col, (v) => (Number.isFinite(v) ? v : null)),
    ),
  ];
  const windowAt = (i) =>
    cols.map((c) =>
      Array.isArray(c)
        ? i === 0 && c.length === fix.count
          ? c
          : c.slice(i, i + fix.count)
        : c.subarray(i, i + fix.count),
    );
  const initial = windowAt(0);
  return (host) => {
    const signal = signals();
    const cleanup = crafted && craftedSurface(host);
    const card = crafted && readoutCard(host);
    let legend;
    const plotHeight = (height) => {
      if (!legend) return height;
      const plot = Math.max(40, height - Math.min(32, Math.floor(height * 0.4)));
      legend.style.height = Math.max(0, height - plot) + "px";
      return plot;
    };
    const hooks = {
      // uPlot creates the legend before init, then uses these dimensions for its
      // first commit. Measuring the native legend earlier can count wrapped rows.
      init: [
        (u, opts) => {
          legend = u.root.querySelector(".u-legend");
          opts.height = plotHeight(opts.height);
        },
      ],
      drawSeries: [
        (_, i) => {
          if (i > 0) signal.draw();
        },
      ],
      ready: [
        () => {
          signal.complete();
          // The first commit has finished. A missing series draw is an absent witness.
          signal.unwitnessed();
        },
      ],
    };
    if (card)
      hooks.setCursor = [
        (u) => {
          const { idx, left, top } = u.cursor;
          if (idx == null || left < 0 || top < 0) return card.hide();
          const bounds = u.over.getBoundingClientRect(),
            outer = host.getBoundingClientRect();
          card.show(
            bounds.left - outer.left + left,
            bounds.top - outer.top + top,
            formatAxis(u.data[0][idx]),
            u.series.slice(1).flatMap((s, i) => {
              const v = u.data[i + 1][idx];
              return s.show ? [s.label + "  " + (v == null ? "—" : formatAxis(v))] : [];
            }),
          );
        },
      ];
    const chart = new UPlot({ ...options, hooks }, initial, host);
    const active = () =>
      chart.cursor.idx != null && chart.cursor.left >= 0 && chart.cursor.top >= 0;
    const state = () =>
      active()
        ? chart.series
            .slice(1)
            .flatMap((s, i) => (s.show ? [chart.data[i + 1][chart.cursor.idx]] : []))
        : [];
    return {
      signal,
      resize: (width, height) => chart.setSize({ width, height: plotHeight(height) }),
      bounds: () => chart.over.getBoundingClientRect(),
      dimensions: () => [chart.width, chart.height + (legend?.getBoundingClientRect().height ?? 0)],
      zoom: (min, max) => chart.setScale("x", { min, max }),
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append: (i) => chart.setData(windowAt(i)),
      window: () => [chart.data[0].length, chart.data[0].at(-1)],
      hoverState: state,
      content: () => ({
        axes: chart.axes.filter((a) => a.show).length,
        ticks: chart.axes.map((a) => a._values?.length ?? null),
        legend: chart.legend.show,
        legendItems: chart.series.length - 1,
        grid: chart.axes.map((a) => a.grid.show),
        tooltip: !!card,
        tooltipVisible: !!card && card.visible(),
        guideVisible: chart.cursor.show && active(),
        activeValues: state().length,
        animation: false,
        decimation: "uPlot pixel paths",
      }),
      projection() {
        const b = chart.over.getBoundingClientRect();
        return {
          color: options.series[1].stroke,
          x: (v) => b.left + chart.valToPos(v, "x"),
          y: (v) => b.top + chart.valToPos(v, "y"),
        };
      },
      destroy() {
        chart.destroy();
        if (card) {
          card.destroy();
          cleanup();
        }
      },
    };
  };
}
