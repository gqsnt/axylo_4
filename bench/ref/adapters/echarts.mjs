import "./crafted.css";
import { CRAFTED_DESIGN as design } from "../spec/v3/design.mjs";
import { aligned, formatAxis, signals, craftedSurface } from "./shared.mjs";

const tooltipValue = (v) => (typeof v === "number" ? formatAxis(v) : String(v ?? ""));

export function echartsOptions(fix, config, operation) {
  const { kind, axylo } = fix;
  const crafted = config === "crafted";
  const option = { animation: false, animationDurationUpdate: 0 };
  let series;
  if (fix.ys) {
    const bar = kind === "bar",
      bubble = kind === "bubble",
      area = kind === "area";
    option.xAxis = bar ? { type: "category", data: fix.categories } : { type: "value" };
    option.yAxis = { type: "value" };
    series = fix.ys.map((ys, i) => {
      let data;
      if (bar) data = Array.from(ys);
      else if (bubble) data = Array.from(fix.x, (x, j) => [x, ys[j], axylo.series[i].size[j]]);
      else if (operation === "stream")
        data = Array.from(fix.x.subarray(0, fix.count), (x, j) => [x, ys[j]]);
      else {
        // A flat typed x/y column needs its stride declared to the ECharts data provider.
        data = new Float64Array(2 * fix.count);
        for (let j = 0; j < fix.count; j++) {
          data[2 * j] = fix.x[j];
          data[2 * j + 1] = ys[j];
        }
      }
      return {
        type: area ? "line" : bubble ? "scatter" : kind,
        name: fix.labels[i],
        data,
        ...(ArrayBuffer.isView(data) && { dimensions: ["x", "y"] }),
        ...(bubble && { symbolSize: (v) => 2 * Math.sqrt(v[2]) }),
        ...(area && { areaStyle: crafted ? { opacity: 0.22 } : {} }),
        ...(crafted &&
          (area || kind === "line") && {
            showSymbol: false,
            lineStyle: { width: design.lineWidth },
          }),
      };
    });
  } else if (fix.slices) {
    series = [
      {
        type: "pie",
        ...(kind === "donut" && { radius: ["37.5%", "75%"] }),
        ...(crafted && { label: { show: false }, labelLine: { show: false } }),
        data: fix.slices.map(({ label, value }) => ({ name: label, value })),
      },
    ];
  } else if (kind === "candlestick") {
    option.xAxis = { type: "category", data: Array.from(fix.x) };
    option.yAxis = { type: "value" };
    series = [
      {
        type: kind,
        data: fix.candles,
        ...(crafted && {
          itemStyle: {
            color: design.palette[1],
            color0: design.palette[2],
            borderColor: design.palette[1],
            borderColor0: design.palette[2],
          },
        }),
      },
    ];
  } else if (kind === "heatmap") {
    option.xAxis = { type: "category", data: axylo.xLabels };
    option.yAxis = { type: "category", data: axylo.yLabels };
    option.visualMap = {
      min: 1,
      max: 40,
      ...(crafted && { show: false, inRange: { color: [design.grid, design.palette[0]] } }),
    };
    series = [{ type: kind, data: fix.cells }];
  } else if (kind === "radar") {
    option.radar = { indicator: axylo.axes.map((name) => ({ name })) };
    series = [
      {
        type: kind,
        data: axylo.series.map(({ name, values }) => ({ name, value: values })),
        ...(crafted && { symbol: "none" }),
      },
    ];
  } else if (["tree", "treemap", "sunburst"].includes(kind)) {
    series = [
      {
        type: kind,
        data: [axylo.data],
        // Treemap sets its own animation defaults ahead of the global options.
        ...(kind === "treemap" && { animation: false, animationDurationUpdate: 0 }),
      },
    ];
  } else if (kind === "sankey") {
    series = [{ type: kind, data: axylo.nodes, links: axylo.links }];
  } else if (kind === "gauge") {
    series = [{ type: kind, data: [{ value: axylo.value }] }];
  } else if (kind === "funnel") {
    series = [{ type: kind, data: axylo.stages }];
  } else if (kind === "graph") {
    series = [{ type: kind, data: axylo.nodes, links: axylo.edges }];
  } else if (kind === "parallel") {
    option.parallelAxis = axylo.dimensions.map(({ label }, dim) => ({ dim, name: label }));
    series = [{ type: kind, data: fix.rows }];
  } else throw new Error("Missing ECharts encoding for " + kind);
  option.series = series;
  if (option.xAxis || kind === "parallel") option.axisPointer = { animation: false };
  if (!crafted) return option;
  Object.assign(option, {
    color: [...design.palette],
    backgroundColor: design.surface,
    textStyle: { fontFamily: design.fontFamily, fontSize: design.axisFontSize, color: design.ink },
    legend: {
      bottom: 0,
      left: "center",
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { color: design.ink },
    },
    tooltip: {
      trigger: aligned(kind) ? "axis" : "item",
      valueFormatter: (v) => (Array.isArray(v) ? v.map(tooltipValue).join("  ") : tooltipValue(v)),
      ...(aligned(kind) && {
        axisPointer: {
          type: "line",
          axis: "x",
          snap: true,
          animation: false,
          lineStyle: { color: design.muted, width: 1, type: "solid" },
        },
      }),
      className: "ref-echarts-tip",
      confine: true,
      transitionDuration: 0,
      hideDelay: 0,
      backgroundColor: design.tooltip.background,
      borderColor: design.tooltip.borderColor,
      borderWidth: 1,
      extraCssText:
        "border-radius:" +
        design.tooltip.borderRadius +
        "px;box-shadow:none;font-variant-numeric:tabular-nums",
      textStyle: {
        color: design.ink,
        fontFamily: design.fontFamily,
        fontSize: design.cardFontSize,
      },
    },
  });
  // Supply an actual toggle target for specialty charts without named series or named legend data.
  if (!fix.slices && !["radar", "funnel"].includes(kind)) for (const s of series) s.name ??= kind;
  if (option.xAxis) {
    option.grid = { left: 52, right: 18, top: 18, bottom: 56 };
    for (const axis of [option.xAxis, option.yAxis]) {
      axis.axisLabel = {
        color: design.axis,
        fontSize: design.axisFontSize,
        ...(axis.type === "value" && { formatter: formatAxis }),
      };
      axis.axisTick = { show: false };
      axis.axisLine = { show: false };
      axis.splitLine = {
        show: axis === option.yAxis,
        lineStyle: { width: 1, color: design.grid, type: "solid" },
      };
    }
  }
  return option;
}

// Decorative elements can be painted before progressive series have produced visible marks.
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
export function prepare({ init }, fix, tier, box, w = {}) {
  const option = echartsOptions(fix, tier, w.operation);
  return (host) => {
    const signal = signals();
    const cleanup = tier === "crafted" ? craftedSurface(host) : null;
    const chart = init(host, null, { renderer: "canvas" });
    let item = null;
    if (option.tooltip?.trigger === "item") {
      chart.on("mouseover", "series", (e) => {
        item = [e.seriesIndex, e.dataIndex];
      });
      chart.on("mouseout", "series", () => {
        item = null;
      });
      chart.getZr().on("globalout", () => {
        item = null;
      });
    }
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
    const hoverState = () => {
      if (item) return [item];
      const axes = chart.getModel().getComponent("axisPointer")?.coordSysAxesInfo?.axesInfo ?? {};
      return Object.values(axes).flatMap((a) =>
        a.axisPointerModel.option.status === "show"
          ? (a.axisPointerModel.option.seriesDataIndices ?? []).map((d) => [
              d.seriesIndex,
              d.dataIndex,
            ])
          : [],
      );
    };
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
      zoom: (min, max) => chart.setOption({ xAxis: { min, max } }),
      domain: () => chart.getModel().getComponent("xAxis").axis.scale.getExtent(),
      append(offset) {
        const j = fix.count + offset - 1;
        chart.setOption({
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
      hoverState,
      content() {
        // ECharts inserts an empty, displayed div before the first hover.
        const tip = host.querySelector(".ref-echarts-tip");
        const tooltipVisible =
          !!tip?.textContent.trim() &&
          tip.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
          tip.offsetWidth > 0 &&
          tip.offsetHeight > 0;
        const model = chart.getModel(),
          axes = ["xAxis", "yAxis"].map((k) => model.getComponent(k)).filter(Boolean);
        return {
          axes: axes.length,
          ticks: axes.map((m) => m.axis.scale.getTicks().length),
          grid: axes.map((m) => m.get(["splitLine", "show"])),
          legend: !!model.getComponent("legend")?.get("show"),
          tooltip: !!model.getComponent("tooltip")?.get("show"),
          legendItems: model.getComponent("legend")?.getData().length ?? 0,
          tooltipVisible,
          guideVisible: option.tooltip?.trigger === "axis" && hoverState().length > 0,
          activeValues: tooltipVisible ? hoverState().length : 0,
          // Series options override the global switch (treemap ships its own default), so audit each one.
          animation:
            Boolean(model.get("animation")) ||
            model.getSeries().some((s) => s.get("animation") !== false),
          decimation: option.series[0].sampling ?? "none",
        };
      },
      projection() {
        if (!option.xAxis || !option.yAxis) return null;
        const b = host.getBoundingClientRect(),
          data = chart.getModel().getSeriesByIndex(0).getData();
        return {
          color: data.getVisual("style")?.stroke ?? data.getVisual("style")?.fill,
          x: (v) => b.left + chart.convertToPixel({ xAxisIndex: 0 }, v),
          y: (v) => b.top + chart.convertToPixel({ yAxisIndex: 0 }, v),
        };
      },
      drawn: () => chart.getModel().getSeriesByIndex(0).getData().count(),
      destroy() {
        chart.dispose();
        cleanup?.();
      },
    };
  };
}
