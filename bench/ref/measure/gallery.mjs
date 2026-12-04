import { sha256 } from "../schema/canonical.mjs";

export function galleryStates(w) {
  if (w.operation === "hover" || w.id === "line-3x120") return ["mounted", "hover"];
  return w.category === "single" ? ["mounted"] : [];
}

export function inlineBudget(limit = 32 * 1024 * 1024) {
  let remaining = limit;
  return (bytes, mime) => {
    const prefix = "data:" + mime + ";base64,";
    const length = prefix.length + 4 * Math.ceil(bytes.length / 3);
    if (length > remaining) return null;
    remaining -= length;
    return prefix + bytes.toString("base64");
  };
}

const nextFrame = (page) => page.evaluate(() => new Promise(requestAnimationFrame));

export async function probeMissAndLeave(page) {
  const targets = await page.evaluate(() => window.ref.hoverProbePoints());
  const result = {};
  for (const [state, { x, y }] of Object.entries(targets)) {
    await page.mouse.move(x, y);
    await nextFrame(page);
    await nextFrame(page);
    result[state] = { x, y, parity: await page.evaluate(() => window.ref.parity()) };
  }
  return result;
}

// The caller supplies an isolated page after the last measurement round. prepare(false)
// is explicit so the perturbation used by the independent visual oracle cannot leak in.
export async function galleryPass({ page }, key, states, save, inline) {
  await page.evaluate(() => window.ref.prepare(false));
  const box = await page.locator("main > section").first().boundingBox();
  if (!box) throw new Error("Missing gallery chart surface");
  const capture = () => page.screenshot({ clip: box, type: "png", scale: "device" });
  const witnessed = await page.evaluate(() => {
    window.refGalleryMount = window.ref.mount();
    return Promise.race([window.ref.firstWitness(), window.refGalleryMount.then(() => false)]);
  });
  const firstFrame = witnessed ? await capture() : null;
  await page.evaluate(() => window.refGalleryMount);
  const items = [];
  let animatedObserved = null;
  for (const state of states) {
    if (state === "hover") {
      const [point] = await page.evaluate(() => window.ref.hoverPoints(1));
      await page.mouse.move(point.x, point.y);
      await nextFrame(page);
    }
    const start = performance.now();
    let previous = await capture(),
      bytes,
      stable;
    do {
      await nextFrame(page);
      bytes = await capture();
      stable = bytes.equals(previous);
      previous = bytes;
    } while (!stable && performance.now() - start < 1500);
    if (state === "mounted" && firstFrame) animatedObserved = !bytes.equals(firstFrame);
    const parity = await page.evaluate(() => window.ref.parity());
    parity.animatedObserved ??= animatedObserved;
    const hash = sha256(bytes),
      mime = "image/png";
    await save(hash, bytes);
    const dataUri = inline?.(bytes, mime);
    items.push({
      key,
      state,
      parity,
      stable,
      sha256: hash,
      mime,
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
      bytes: bytes.length,
      path: "evidence/" + hash,
      ...(dataUri && { dataUri }),
    });
  }
  return items;
}
