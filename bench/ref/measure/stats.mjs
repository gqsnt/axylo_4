// The unit of resampling is a repetition. Frames from the same replay are dependent.
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = Math.imul(state ^ (state >>> 15), state | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(values, rng) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function sorted(values) {
  if (!values.length || !values.every(Number.isFinite))
    throw new RangeError("Expected finite samples");
  return values.slice().sort((a, b) => a - b);
}

function at(values, p) {
  const index = (values.length - 1) * p;
  const lo = Math.floor(index);
  return values[lo] + (values[Math.ceil(index)] - values[lo]) * (index - lo);
}

export function quantile(values, p) {
  if (!(p >= 0 && p <= 1)) throw new RangeError("Invalid quantile");
  return at(sorted(values), p);
}

export function bootstrapCI(
  samples,
  { seed = 20261201, iterations = 2000, statistic = (v) => quantile(v, 0.5) } = {},
) {
  const rng = random(seed);
  if (!samples.length || !Number.isSafeInteger(iterations) || iterations < 1)
    throw new RangeError("Invalid bootstrap design");
  if (samples.length < 2) return null;
  const estimates = sorted(
    Array.from({ length: iterations }, () =>
      statistic(samples.map(() => samples[Math.floor(rng() * samples.length)])),
    ),
  );
  return [at(estimates, 0.025), at(estimates, 0.975)];
}

export function summarize(values, ci = true) {
  const s = sorted(values);
  return {
    n: s.length,
    min: s[0],
    median: at(s, 0.5),
    p95: at(s, 0.95),
    p99: at(s, 0.99),
    max: s.at(-1),
    iqr: at(s, 0.75) - at(s, 0.25),
    ...(ci && { ci95: bootstrapCI(values) }),
  };
}

export function pooled(blocks) {
  // Pool the individual operations for tails. Bootstrap whole replay blocks for the median.
  const values = blocks.flat();
  const summary = summarize(values, false);
  summary.ci95 = bootstrapCI(blocks, { statistic: (b) => quantile(b.flat(), 0.5) });
  return summary;
}

export function theilSen(points) {
  const slopes = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j][0] - points[i][0];
      if (dx) slopes.push((points[j][1] - points[i][1]) / dx);
    }
  }
  return quantile(slopes, 0.5);
}

// Within-replay medians keep a 200-event hover sweep from becoming 200 independent pairs.
export function pairedRatio(axyloBlocks, peerBlocks) {
  const peer = new Map(peerBlocks.map(({ blockId, value }) => [blockId, value]));
  const pairs = [];
  for (const { blockId, value } of axyloBlocks) {
    const denominator = peer.get(blockId);
    if (!peer.has(blockId)) continue;
    // Signed PSS deltas and zero denominators cannot express a multiplicative cost.
    // Dropping just the inconvenient repetitions would bias the paired estimate.
    if (!(Number.isFinite(value) && value >= 0 && denominator > 0 && Number.isFinite(denominator)))
      return null;
    pairs.push(value / denominator);
  }
  if (!pairs.length) return null;
  const ratio = quantile(pairs, 0.5);
  return {
    ratio,
    speedup: ratio > 0 ? 1 / ratio : null,
    n: pairs.length,
    ci95: pairs.length < 2 ? null : bootstrapCI(pairs),
  };
}
