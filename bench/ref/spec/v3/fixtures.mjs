import { random } from "../../measure/stats.mjs";

export function fixture(kind, points, series, steps = 0, seed = 20261201, gaps) {
  const rng = random(seed);
  const phase = rng() * Math.PI;
  const array = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const names = (n, stem) => array(n, (i) => `${stem} ${i + 1}`);
  const wave = (i, j) =>
    50 + 10 * j + 14 * Math.sin(i / 11 + j + phase) + 6 * Math.cos(i / 29 + j + phase);
  const axylo = { label: `Benchmark ${kind}` };

  if (["line", "area", "scatter", "bubble", "bar"].includes(kind)) {
    const count = points ?? { bar: 24, scatter: 10_000, bubble: 1000 }[kind] ?? 120;
    const nSeries = series ?? (["scatter", "bubble"].includes(kind) ? 1 : 3);
    const x = Float64Array.from({ length: count + steps }, (_, i) => i);
    const ys = array(nSeries, (j) =>
      Float64Array.from(x, (i) =>
        kind === "bar"
          ? 20 + ((i * 13 + j * 7) % 35)
          : wave(i, j) + (kind === "scatter" ? 0.8 * (i % 31) : 0),
      ),
    );
    if (gaps?.gapEvery) {
      for (const y of ys) for (let i = gaps.gapOffset; i < count; i += gaps.gapEvery) y[i] = NaN;
    }
    const labels = names(nSeries, "Series");
    const categories = kind === "bar" ? names(count, "Day") : undefined;
    const axSeries = labels.map((name, i) => ({ name, values: ys[i] }));
    if (kind === "bubble") {
      axylo.maxRadius = 8;
      axylo.series = [
        {
          name: labels[0],
          x,
          y: ys[0],
          size: Float64Array.from(x, () => 1 + Math.floor(rng() * 64)),
        },
      ];
    } else if (kind === "scatter") axylo.series = [{ name: labels[0], x, y: ys[0] }];
    else axylo.data = kind === "bar" ? { categories, series: axSeries } : { x, series: axSeries };
    return { kind, axylo, x, ys, labels, categories, count };
  }

  if (kind === "donut" || kind === "pie") {
    const slices = names(8, "Slice").map((label, i) => ({ label, value: 17 - i * 2 }));
    axylo.data = slices;
    return { kind, axylo, slices };
  }

  if (kind === "candlestick") {
    const x = Float64Array.from({ length: 200 }, (_, i) => i);
    const open = Float64Array.from(x, (i) => 60 + wave(i, 0) / 2);
    const close = Float64Array.from(open, (v, i) => v + 3 * Math.sin(i * 3 + 0.2));
    const high = Float64Array.from(open, (v, i) => Math.max(v, close[i]) + 1);
    const low = Float64Array.from(open, (v, i) => Math.min(v, close[i]) - 1);
    Object.assign(axylo, { x, open, close, high, low });
    return { kind, axylo, x, candles: Array.from(x, (i) => [open[i], close[i], low[i], high[i]]) };
  }

  if (kind === "heatmap") {
    const cols = 24;
    const rows = 7;
    const xLabels = array(cols, (i) => String(i).padStart(2, "0"));
    const yLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const values = Float64Array.from(
      { length: rows * cols },
      (_, i) => 1 + ((i * 13 + (i >> 2)) % 40),
    );
    Object.assign(axylo, { cols, rows, xLabels, yLabels, values });
    return {
      kind,
      axylo,
      cells: Array.from(values, (v, i) => [i % cols, Math.floor(i / cols), v]),
    };
  }

  if (kind === "radar") {
    axylo.axes = names(6, "Axis");
    axylo.series = names(3, "Series").map((name, j) => ({
      name,
      values: array(6, (i) => 20 + ((i * 17 + j * 11) % 70)),
    }));
    return { kind, axylo };
  }

  if (kind === "treemap" || kind === "sunburst" || kind === "tree") {
    // One root, three groups and 36 leaves.
    axylo.data = {
      id: "root",
      name: "Portfolio",
      label: "Portfolio",
      children: array(3, (i) => ({
        id: `g${i}`,
        name: `Group ${i + 1}`,
        label: `Group ${i + 1}`,
        children: array(12, (j) => ({
          id: `g${i}-${j}`,
          name: `Item ${i * 12 + j + 1}`,
          label: `Item ${i * 12 + j + 1}`,
          value: 1 + (((i + 3) * (j + 4)) % 17),
        })),
      })),
    };
    return { kind, axylo };
  }

  if (kind === "sankey") {
    const nodes = array(12, (i) => ({ id: `Node ${i + 1}`, name: `Node ${i + 1}` }));
    const links = array(20, (i) => {
      const layer = Math.floor(i / 10) * 4;
      const j = i % 10;
      return {
        source: nodes[layer + (j % 4)].id,
        target: nodes[layer + 4 + ((j + Math.floor(j / 4)) % 4)].id,
        value: 1 + ((i * 3) % 7),
      };
    });
    Object.assign(axylo, { nodes, links });
    return { kind, axylo };
  }

  if (kind === "gauge") {
    Object.assign(axylo, { value: 72, min: 0, max: 100 });
    return { kind, axylo };
  }

  if (kind === "funnel") {
    axylo.stages = names(6, "Stage").map((name, i) => ({
      name,
      value: 120 - 19 * i,
    }));
    return { kind, axylo };
  }

  if (kind === "graph") {
    const nodes = array(40, (i) => {
      const angle = i * (Math.PI * (3 - Math.sqrt(5)));
      const r = Math.sqrt((i + 1) / 40);
      return {
        id: `n${i}`,
        name: `Node ${i + 1}`,
        label: `Node ${i + 1}`,
        x: r * Math.cos(angle),
        y: r * Math.sin(angle),
      };
    });
    const edges = array(60, (i) => ({
      source: nodes[i % 40].id,
      target: nodes[(i + (i < 40 ? 1 : 7)) % 40].id,
    }));
    Object.assign(axylo, { nodes, edges, layout: "fixed" });
    return { kind, axylo };
  }

  if (kind === "parallel") {
    axylo.dimensions = names(5, "Axis").map((label, j) => ({
      label,
      values: Float64Array.from({ length: 1000 }, (_, i) => wave(i, j) + (i % 31)),
    }));
    const rows = array(1000, (i) => axylo.dimensions.map(({ values }) => values[i]));
    return { kind, axylo, rows };
  }

  // Catalog extension: small deterministic inputs shaped like each chart's public options.
  if (kind === "calendar") {
    const day = 86_400_000,
      start = Date.UTC(2026, 0, 1);
    const dates = array(365, (i) => new Date(start + i * day).toISOString().slice(0, 10));
    const values = Float64Array.from(dates, (_, i) => Math.round(wave(i, 0)));
    Object.assign(axylo, { dates, values });
    return { kind, axylo, count: 365 };
  }
  if (kind === "bullet") {
    axylo.items = names(5, "Metric").map((label, i) => ({
      label,
      value: 40 + 9 * i,
      target: 50 + 8 * i,
      ranges: [30, 60, 100],
    }));
    return { kind, axylo, count: 5 };
  }
  if (kind === "slope") {
    axylo.columns = ["2025", "2026"];
    axylo.series = names(8, "Item").map((name, i) => ({
      name,
      values: Float64Array.of(20 + ((i * 11) % 40), 24 + ((i * 11) % 40) + ((i % 3) - 1) * 9),
    }));
    return { kind, axylo, count: 8 };
  }
  if (kind === "dumbbell") {
    const categories = names(8, "Item");
    const start = Float64Array.from(categories, (_, i) => 20 + ((i * 11) % 40));
    const end = Float64Array.from(start, (v, i) => v + ((i % 3) - 1) * 9 + 4);
    Object.assign(axylo, { categories, start, end });
    return { kind, axylo, count: 8 };
  }
  if (kind === "lollipop" || kind === "waterfall" || kind === "polar-bar") {
    const categories = names(12, kind === "polar-bar" ? "Sector" : "Step");
    // Waterfall alternates gains with a loss every fourth step so both colours draw.
    const values = Float64Array.from(categories, (_, i) =>
      kind === "waterfall" ? (i % 4 === 3 ? -1 : 1) * (5 + ((i * 7) % 13)) : 10 + ((i * 7) % 23),
    );
    Object.assign(axylo, { categories, values });
    return { kind, axylo, count: 12 };
  }
  if (kind === "histogram") {
    // Sum of four uniforms: a bell shape with a known [0, 100) support.
    const values = Float64Array.from({ length: 10_000 }, () => {
      let v = 0;
      for (let k = 0; k < 4; k++) v += rng();
      return v * 25;
    });
    Object.assign(axylo, { values, bins: 30 });
    return { kind, axylo, count: values.length };
  }
  if (kind === "chord") {
    const labels = names(6, "Group");
    // Diagonal zero so no group flows to itself.
    const matrix = array(6, (r) => array(6, (c) => (r === c ? 0 : 1 + (((r * 6 + c) * 5) % 9))));
    Object.assign(axylo, { labels, matrix });
    return { kind, axylo, count: 6 };
  }

  throw new Error(`No fixture for ${kind}`);
}

// Each chart owns its columns, including repeated kinds on the same dashboard.
export function fixtures(workload, seed = 20261201) {
  return workload.charts.map((kind, index) =>
    fixture(
      kind,
      workload.points,
      workload.series,
      workload.operation === "stream" ? workload.steps : 0,
      seed + index,
      workload,
    ),
  );
}

// A second rendering with changed data and the same chart chrome rules out axes-only
// screenshots. This is a separate, untimed replay for every renderer.
export function perturb(f) {
  if (f.ys) {
    for (const y of f.ys) {
      let lo = Infinity,
        hi = -Infinity;
      for (let i = 0; i < y.length; i++) {
        if (y[i] < lo) lo = y[i];
        if (y[i] > hi) hi = y[i];
      }
      const mid = (lo + hi) / 2,
        half = Math.floor(y.length / 2);
      const copy = y.slice();
      for (let i = 0; i < y.length; i++) {
        const v = copy[(i + Math.ceil(y.length / 3)) % y.length];
        y[i] = i < half ? mid + (v - mid) * 0.35 : v;
      }
    }
  } else if (f.slices) {
    const values = f.slices.map((s) => s.value).reverse();
    f.slices.forEach((s, i) => (s.value = values[i]));
  } else if (f.candles) {
    for (let i = 0; i < f.x.length; i++) {
      const d = 15 * Math.sin(i / 15);
      for (const k of ["open", "high", "low", "close"]) f.axylo[k][i] += d;
      f.candles[i] = f.candles[i].map((v) => v + d);
    }
  } else if (f.cells) {
    f.axylo.values.reverse();
    for (let i = 0; i < f.cells.length; i++) f.cells[i][2] = f.axylo.values[i];
  } else if (f.kind === "radar") for (const s of f.axylo.series) s.values.reverse();
  else if (f.axylo.data?.children) {
    f.axylo.data.children[0].children.push(...f.axylo.data.children[1].children.splice(0, 8));
    for (const g of f.axylo.data.children) g.children.reverse();
  } else if (f.kind === "sankey") for (const link of f.axylo.links) link.value = 10 - link.value;
  else if (f.kind === "gauge") f.axylo.value = 28;
  else if (f.kind === "funnel")
    f.axylo.stages.forEach((s, i) => {
      s.value = 120 / (i + 1);
    });
  else if (f.kind === "graph") for (const n of f.axylo.nodes) n.x = -n.x;
  else if (f.kind === "parallel") {
    for (const d of f.axylo.dimensions) d.values.reverse();
    f.axylo.dimensions[1].values.reverse();
    for (let i = 0; i < f.rows.length; i++) f.rows[i] = f.axylo.dimensions.map((d) => d.values[i]);
  } else throw new Error("Missing visual perturbation for " + f.kind);
  return f;
}
