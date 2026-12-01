// https://echarts.apache.org/handbook/en/basics/import/ and option.series-line.sampling
import { PALETTE, INK, GRID, FONT, formatAxis, signals } from "./shared.mjs";
export function echartsOptions(fix, tier, operation) {
  const { kind, axylo } = fix;
  const raw = tier === "raw";
  const polished = tier === "polished";
  const grouped = ["line", "area", "bar"].includes(kind);
  const cartesian = grouped || ["bubble", "scatter", "candlestick", "heatmap"].includes(kind);
  let series;
  let xAxis;
  let yAxis;
  let required = {};
  if (kind === "bubble") {
    xAxis = { type: "value" };
    yAxis = { type: "value" };
    series = [
      {
        type: "scatter",
        name: fix.labels[0],
        data: Array.from(fix.x, (x, j) => [x, fix.ys[0][j], fix.axylo.series[0].size[j]]),
        symbolSize: (v) => 2 * Math.sqrt(v[2]),
      },
    ];
  } else if (grouped || kind === "scatter") {
    const bar = kind === "bar";
    const scatter = kind === "scatter";
    xAxis = bar ? { type: "category", data: fix.categories } : { type: "value" };
    yAxis = { type: "value" };
    series = fix.ys.map((values, i) => {
      let data;
      if (bar) data = Array.from(values);
      else if (operation === "stream")
        data = Array.from(fix.x.subarray(0, fix.count), (x, j) => [x, values[j]]);
      else {
        data = new Float64Array(fix.count * 2);
        for (let j = 0; j < fix.count; j++) {
          data[j * 2] = fix.x[j];
          data[j * 2 + 1] = values[j];
        }
      }
      return {
        type: kind === "area" ? "line" : kind,
        name: fix.labels[i],
        data,
        ...(!bar && { dimensions: ["x", "y"], encode: { x: "x", y: "y", tooltip: "y" } }),
        ...(kind === "area" && { areaStyle: { opacity: 0.22 } }),
        ...(!bar && !scatter && (raw || polished) && { showSymbol: false }),
        ...(raw && kind === "line" && fix.count >= 100_000 && { sampling: "lttb" }),
        ...(raw &&
          scatter && {
            large: true,
            largeThreshold: 2000,
            progressive: 2500,
            progressiveThreshold: 3000,
            symbolSize: 4,
          }),
        ...(polished && !bar && !scatter && { lineStyle: { width: 2 } }),
        ...(polished && scatter && { symbolSize: 4 }),
        ...(polished && bar && { itemStyle: { borderRadius: [3.5, 3.5, 0, 0] } }),
      };
    });
  } else if (kind === "donut" || kind === "pie") {
    series = [
      {
        type: "pie",
        radius: kind === "pie" ? "75%" : polished ? ["45%", "82%"] : ["50%", "75%"],
        ...(polished && {
          center: ["50%", "45%"],
          label: { show: false },
          itemStyle: { borderColor: "#fff", borderWidth: 1.5, borderRadius: 2 },
        }),
        data: fix.slices.map(({ label, value }) => ({ name: label, value })),
      },
    ];
  } else if (kind === "candlestick") {
    xAxis = { type: "category", data: Array.from(fix.x) };
    yAxis = { type: "value", scale: true };
    series = [{ type: kind, data: fix.candles }];
  } else if (kind === "heatmap") {
    xAxis = { type: "category", data: axylo.xLabels };
    yAxis = { type: "category", data: axylo.yLabels };
    required.visualMap = {
      type: "continuous",
      min: 1,
      max: 40,
      show: false,
      ...(polished && { inRange: { color: ["#e3effe", "#6ea2e8", "#123e89"] } }),
    };
    series = [{ type: kind, data: fix.cells }];
  } else if (kind === "radar") {
    required.radar = { indicator: axylo.axes.map((name) => ({ name, max: 90 })) };
    series = [
      {
        type: kind,
        data: axylo.series.map(({ name, values }) => ({
          name,
          value: values,
          areaStyle: { opacity: 0.2 },
        })),
      },
    ];
  } else if (kind === "tree") {
    series = [{ type: "tree", data: [axylo.data], initialTreeDepth: -1 }];
  } else if (kind === "treemap" || kind === "sunburst") {
    series = [
      { type: kind, data: [axylo.data], ...(kind === "treemap" && { breadcrumb: { show: !raw } }) },
    ];
  } else if (kind === "sankey") {
    series = [
      {
        type: kind,
        data: axylo.nodes,
        links: axylo.links,
        ...(polished && { lineStyle: { color: "gradient", opacity: 0.4 } }),
      },
    ];
  } else if (kind === "gauge") {
    series = [
      {
        type: kind,
        min: axylo.min,
        max: axylo.max,
        data: [{ value: axylo.value }],
        ...(polished && { progress: { show: true, roundCap: true }, detail: { color: INK } }),
      },
    ];
  } else if (kind === "funnel") {
    series = [{ type: kind, data: axylo.stages }];
  } else if (kind === "graph") {
    series = [
      { type: kind, layout: "none", data: axylo.nodes, links: axylo.edges, symbolSize: 10 },
    ];
  } else if (kind === "parallel") {
    required.parallelAxis = axylo.dimensions.map(({ label }, dim) => ({
      dim,
      name: label,
      type: "value",
    }));
    series = [{ type: kind, data: fix.rows, ...(polished && { lineStyle: { opacity: 0.3 } }) }];
  } else {
    throw new Error(`No ECharts input for ${kind}`);
  }

  if (raw) for (const entry of series) entry.silent = true;
  if (polished && cartesian) {
    for (const axis of [xAxis, yAxis]) {
      axis.axisLabel = { color: INK, ...(axis.type === "value" && { formatter: formatAxis }) };
      axis.axisLine = { show: false };
      axis.axisTick = { show: false };
    }
    xAxis.splitLine = { show: false };
    yAxis.splitLine = { show: yAxis.type === "value", lineStyle: { color: GRID } };
  }
  const legend =
    polished &&
    (grouped || ["scatter", "bubble", "pie", "donut", "radar", "funnel"].includes(kind));
  return {
    ...required,
    ...(cartesian && { xAxis, yAxis }),
    ...(raw && { animation: false }),
    ...(polished && {
      animation: false,
      color: PALETTE,
      textStyle: { fontFamily: FONT, color: INK, fontSize: 12 },
      ...(cartesian && { grid: { left: 48, right: 12, top: 16, bottom: legend ? 55 : 30 } }),
      ...(legend && {
        legend: { bottom: 4, itemWidth: 10, itemHeight: 10, textStyle: { color: INK } },
      }),
      tooltip: {
        trigger: grouped ? "axis" : "item",
        transitionDuration: 0,
        confine: true,
        backgroundColor: "#fff",
        borderColor: GRID,
        textStyle: { color: INK, fontFamily: FONT, fontSize: 12 },
        valueFormatter: (value) => (typeof value === "number" ? formatAxis(value) : String(value)),
      },
    }),
    series,
  };
}

// Look only at series geometry. Axes, legends and backgrounds are already visible
// during the initial animation and cannot witness a data-bearing frame.
function hasMark(chart, kind, box) {
  const model = chart.getModel()?.getSeriesByIndex(0);
  if (!model) return false;
  const data = model.getData(),
    view = chart.getViewOfSeriesModel(model);
  const items = [
    view?._polyline,
    data.getItemGraphicEl(Math.floor(data.count() / 2)),
    data.getItemGraphicEl(0),
  ];
  // Large/progressive series use batch displayables instead of per-item elements.
  if (view?.group && items.every((el) => !el)) items.push(...view.group.childrenRef().slice(0, 4));
  let visits = 0;
  function painted(el) {
    if (!el || ++visits > 48 || el.ignore || el.invisible) return false;
    if (el.isGroup) return el.childrenRef().slice(0, 6).some(painted);
    if (
      el.type === "text" ||
      el.type === "tspan" ||
      !el.shouldBePainted?.(box.width, box.height, true, true)
    )
      return false;
    if (el.shape?.startAngle !== undefined && el.shape.endAngle === el.shape.startAngle)
      return false;
    if (kind === "gauge" && !["pointer", "sector", "sausage"].includes(el.type)) return false;
    const points = el.shape?.points;
    if (points?.length > 3 && typeof points[0] === "number") {
      // getBoundingRect can traverse an entire million-point path.
      const last = points.length - 2;
      return (
        Number.isFinite(points[0] + points[1] + points[last] + points[last + 1]) &&
        (points[0] !== points[last] || points[1] !== points[last + 1])
      );
    }
    const r = el.getBoundingRect();
    return Number.isFinite(r.width + r.height) && r.width + r.height > 0;
  }
  return items.some(painted);
}
export function prepare({ init }, fix, tier, box, w, arm) {
  const option = echartsOptions(fix, tier, w.operation);
  const signal = signals();
  return (host) => {
    const chart = init(host, null, {
      renderer: arm === "echarts-svg" ? "svg" : "canvas",
      useDirtyRect: tier === "polished",
      width: box.width,
      height: box.height,
    });
    let witnessed = false;
    chart.on("rendered", () => {
      witnessed ||= hasMark(chart, fix.kind, box);
      signal.draw(witnessed);
    });
    // Register before setOption: a synchronous render can also finish synchronously.
    chart.on("finished", () => {
      signal.complete();
      signal.unwitnessed();
    });
    chart.setOption(option);
    return {
      signal,
      resize: (width, height) => chart.resize({ width, height }),
      dimensions: () => [chart.getWidth(), chart.getHeight()],
      bounds() {
        const a = chart.getModel().getComponent("grid")?.coordinateSystem.getRect(),
          b = host.getBoundingClientRect();
        return a ? { left: b.left + a.x, top: b.top + a.y, width: a.width, height: a.height } : b;
      },
      zoom: (min, max) => chart.setOption({ animationDurationUpdate: 0, xAxis: { min, max } }),
      domain: () => chart.getModel().getComponent("xAxis").axis.scale.getExtent(),
      append(offset) {
        const j = fix.count + offset - 1;
        chart.setOption({
          animationDurationUpdate: 0,
          series: option.series.map(({ data }, i) => {
            data.shift();
            data.push([fix.x[j], fix.ys[i][j]]);
            return { data };
          }),
        });
      },
      window() {
        const d = chart.getModel().getSeriesByIndex(0).getRawData();
        return [d.count(), d.get("x", d.count() - 1)];
      },
      hoverState: () => {
        const axes = chart.getModel().getComponent("axisPointer")?.coordSysAxesInfo?.axesInfo ?? {};
        return Object.values(axes).flatMap((a) =>
          a.axisPointerModel.option.status === "show"
            ? (a.axisPointerModel.option.seriesDataIndices ?? []).map((d) => [
                d.seriesIndex,
                d.dataIndex,
              ])
            : [],
        );
      },
      content() {
        const model = chart.getModel(),
          axes = ["xAxis", "yAxis"].map((k) => model.getComponent(k)).filter(Boolean);
        return {
          axes: axes.length,
          ticks: axes.map((m) => m.axis.scale.getTicks().length),
          grid: axes.map((m) => m.get(["splitLine", "show"])),
          legend: !!model.getComponent("legend")?.get("show"),
          tooltip: !!model.getComponent("tooltip")?.get("show"),
          animation: model.get("animation"),
          decimation: option.series[0].sampling ?? "none",
        };
      },
      projection() {
        const b = host.getBoundingClientRect(),
          data = chart.getModel().getSeriesByIndex(0).getData();
        return {
          color: data.getVisual("style")?.stroke ?? data.getVisual("style")?.fill,
          x: (v) => b.left + chart.convertToPixel({ xAxisIndex: 0 }, v),
          y: (v) => b.top + chart.convertToPixel({ yAxisIndex: 0 }, v),
        };
      },
      drawn: () => chart.getModel().getSeriesByIndex(0).getData().count(),
      destroy: () => chart.dispose(),
    };
  };
}
