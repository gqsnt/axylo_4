import { PALETTE, formatAxis } from "./shared.mjs";
import { wrapHandle } from "./axylo-compat.mjs";
export function axyloOptions(fix, tier, start = 0) {
  const polished = tier === "polished";
  const { kind, axylo } = fix;
  const options = { ...axylo };
  if (kind === "line" || kind === "area" || kind === "bar") {
    const series = axylo.data.series.map((s, i) => ({
      ...s,
      ...(polished && { color: PALETTE[i % PALETTE.length] }),
      ...(fix.x.length > fix.count && { values: s.values.subarray(start, start + fix.count) }),
    }));
    options.data = {
      ...axylo.data,
      series,
      ...(fix.x.length > fix.count && { x: fix.x.subarray(start, start + fix.count) }),
    };
  }
  if (!polished) return options;
  if (["line", "area", "bar", "scatter"].includes(kind)) {
    options.yFormat = formatAxis;
    if (kind !== "bar") options.xFormat = formatAxis;
  }
  if (kind === "scatter" || kind === "radar") {
    options.series = axylo.series.map((s, i) => ({ ...s, color: PALETTE[i % PALETTE.length] }));
  }
  if (kind === "donut" || kind === "pie") {
    if (kind === "donut") options.innerRadiusRatio = 0.55;
    options.data = fix.slices.map((s, i) => ({ ...s, color: PALETTE[i] }));
  }
  if (kind === "heatmap")
    options.color = { domain: [1, 40], stops: ["#e3effe", "#6ea2e8", "#123e89"] };
  if (kind === "funnel") options.stages = axylo.stages.map((s, i) => ({ ...s, color: PALETTE[i] }));
  return options;
}

export function prepare(product, fix, tier) {
  const config = axyloOptions(fix, tier);
  const legend = ["line", "area", "bar", "scatter", "bubble", "radar", "pie", "donut", "funnel"].includes(
    fix.kind,
  );
  const features =
    tier === "polished"
      ? [...product.interactive(), ...(legend ? [product.legend({ position: "bottom" })] : [])]
      : undefined;
  return (host) =>
    wrapHandle(product[fix.kind](host, config, features && { features }), host, fix, config, (i) =>
      axyloOptions(fix, tier, i),
    );
}
