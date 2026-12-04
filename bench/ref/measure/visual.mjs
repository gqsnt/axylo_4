import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { sha256 } from "../schema/canonical.mjs";
const require = createRequire(import.meta.url);
const { PNG } = require(
  join(dirname(require.resolve("playwright-core/package.json")), "lib/utilsBundle.js"),
);

async function capture(cdp) {
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  const bytes = Buffer.from(data, "base64");
  return { image: PNG.sync.read(bytes), hash: sha256(bytes), bytes };
}
export function pixelDiff(a, b, region, dpr = 1) {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error("Screenshot dimensions changed");
  let changed = 0;
  const x0 = Math.max(0, Math.ceil(region.x * dpr)),
    y0 = Math.max(0, Math.ceil(region.y * dpr)),
    x1 = Math.min(a.width, Math.floor(region.right * dpr)),
    y1 = Math.min(a.height, Math.floor(region.bottom * dpr));
  if (x1 <= x0 || y1 <= y0) throw new Error("Empty visual region");
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = 4 * (y * a.width + x);
      // Luminance-only and low-chroma marks count equally.
      if ([0, 1, 2].some((k) => Math.abs(a.data[i + k] - b.data[i + k]) >= 9)) changed++;
    }
  return changed;
}
export async function visualPass(page, cdp, control, save) {
  await page.evaluate(() => window.ref.prepare());
  const blank = await capture(cdp);
  // This whole pass is an untimed replay. Capture the first signalled checkpoint
  // as well as the terminal frame so an axes-only entrance cannot validate latency.
  async function replay() {
    const witnessed = await page.evaluate(() => {
      window.refPending = window.ref.mount();
      return Promise.race([window.ref.firstWitness(), window.refPending.then(() => false)]);
    });
    const first = await capture(cdp);
    await page.evaluate(async () => {
      await window.refPending;
      delete window.refPending;
    });
    return { witnessed, first };
  }
  const initial = await replay();
  const { regions, dpr, width, inventory } = await page.evaluate(() => ({
    regions: window.ref.geometry(),
    dpr: devicePixelRatio,
    width: innerWidth,
    inventory: window.ref.inventory(),
  }));
  const rendered = await capture(cdp);
  const shotScale = rendered.image.width / width;
  if (shotScale !== 1 && shotScale !== dpr)
    throw new Error("Screenshot physical/CSS scale mismatch");
  const fidelityInput = await page.evaluate(() => window.ref.envelope?.() ?? null);
  const fidelity = fidelityInput ? envelopeError(rendered.image, fidelityInput, shotScale) : null;
  await page.evaluate(async () => {
    window.ref.release();
    await window.ref.prepare(true);
  });
  const variant = await replay();
  const alternative = await capture(cdp);
  const perChart = regions.map((r) => ({
    animatedObserved: initial.witnessed
      ? pixelDiff(initial.first.image, rendered.image, r, shotScale) > 0
      : null,
    firstDataPixels: pixelDiff(initial.first.image, variant.first.image, r, shotScale),
    nonBgPixels: pixelDiff(blank.image, rendered.image, r, shotScale),
    dataPixels: pixelDiff(rendered.image, alternative.image, r, shotScale),
  }));
  const ok = perChart.every((r) =>
    control ? r.nonBgPixels === 0 && r.dataPixels === 0 : r.nonBgPixels >= 8 && r.dataPixels >= 8,
  );
  const hashes = [];
  for (const shot of [blank, initial.first, rendered, variant.first, alternative]) {
    await save?.(shot.hash, shot.bytes);
    hashes.push(shot.hash);
  }
  return {
    firstWitnessValidated:
      initial.witnessed &&
      variant.witnessed &&
      (control || perChart.every((r) => r.firstDataPixels >= 8)),
    status: ok ? "ok" : "failed",
    nonBgPixels: perChart.reduce((n, r) => n + r.nonBgPixels, 0),
    perChart,
    hashes,
    inventory,
    fidelity,
  };
}
function envelopeError(image, { columns, color, region }, dpr) {
  let sum = 0,
    matched = 0,
    missing = 0;
  for (const [cssX, lo, hi] of columns) {
    let top = Infinity,
      bottom = -Infinity;
    for (let x = Math.ceil(cssX * dpr); x < Math.ceil((cssX + 1) * dpr); x++) {
      for (
        let y = Math.max(0, Math.ceil(region.y * dpr));
        y < Math.min(image.height, Math.floor(region.bottom * dpr));
        y++
      ) {
        const i = 4 * (y * image.width + x);
        if (color.every((v, k) => Math.abs(v - image.data[i + k]) <= 18)) {
          top = Math.min(top, y / dpr);
          bottom = Math.max(bottom, y / dpr);
        }
      }
    }
    if (!Number.isFinite(top)) {
      missing++;
      continue;
    }
    sum += Math.abs(lo - top) + Math.abs(hi - bottom);
    matched++;
  }
  return {
    meanAbsoluteEdgeErrorCssPx: matched ? sum / (2 * matched) : null,
    matchedColumns: matched,
    missingColumns: missing,
  };
}
