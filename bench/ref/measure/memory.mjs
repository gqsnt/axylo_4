import { readFile } from "node:fs/promises";
import { collectTrace, traceWindow } from "./trace.mjs";
import { protocol } from "../spec/v3/manifest.mjs";
import { theilSen } from "./stats.mjs";

async function identity(session, page) {
  const tag = "ref-memory-pid";
  const { events } = await collectTrace(
    session,
    () =>
      page.evaluate((t) => {
        performance.mark(t + ":start");
        performance.mark(t + ":end");
      }, tag),
    ["blink.user_timing"],
  );
  const { start } = traceWindow(events, tag);
  const { processInfo } = await session.send("SystemInfo.getProcessInfo");
  const gpu = processInfo.filter((p) => /^gpu$/i.test(p.type));
  return { renderer: start.pid, gpu: gpu.length === 1 ? gpu[0].id : null };
}
async function pss(pid, type) {
  if (!Number.isSafeInteger(pid)) throw new Error("Unattributed " + type + " PID");
  const dir = "/proc/" + pid + "/";
  const flag = type === "gpu" ? "--type=gpu-process" : "--type=" + type;
  async function birth() {
    const [cmd, stat] = await Promise.all([
      readFile(dir + "cmdline", "utf8"),
      readFile(dir + "stat", "utf8"),
    ]);
    if (!cmd.split(/[\0\s]+/).includes(flag))
      throw new Error("Linux process identity mismatch: " + pid);
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  }
  const time = await birth(),
    text = await readFile(dir + "smaps_rollup", "utf8");
  const m = text.match(/^Pss:\s+(\d+) kB$/m);
  if (!m || time !== (await birth())) throw new Error("Unstable process identity/PSS for " + pid);
  return Number(m[1]) * 1024;
}
async function gc(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
}
async function snapshot(cdp, page, ids, warnings) {
  await gc(cdp);
  const heap = await cdp.send("Runtime.getHeapUsage"),
    dom = await cdp.send("Memory.getDOMCounters");
  const inv = await page.evaluate(() => window.ref.inventory());
  const optional = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      warnings.add(e.message);
      return null;
    }
  };
  return {
    jsHeapRetainedBytes: heap.usedSize,
    backingStorageBytes: heap.backingStorageSize ?? null,
    domNodes: dom.nodes,
    eventListeners: dom.jsEventListeners,
    documents: dom.documents,
    canvasBackingBytes: inv.canvasBackingBytes,
    canvases: inv.canvases,
    rendererPssBytes: await optional(() => pss(ids.renderer, "renderer")),
    gpuPssBytes: await optional(() => pss(ids.gpu, "gpu-process")),
  };
}
function delta(a, b, k) {
  return Number.isFinite(a[k]) && Number.isFinite(b[k]) ? b[k] - a[k] : null;
}
async function detachCount(cdp) {
  const chunks = [];
  const on = (e) => chunks.push(e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", on);
  try {
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    const { snapshot, nodes } = JSON.parse(chunks.join(""));
    const f = snapshot.meta.node_fields,
      detached = f.indexOf("detachedness"),
      type = f.indexOf("type");
    if (detached < 0 || type < 0) throw new Error("Heap snapshot has no detachedness metadata");
    const native = snapshot.meta.node_types[type].indexOf("native");
    let count = 0;
    for (let i = 0; i < nodes.length; i += f.length)
      if (nodes[i + detached] === 2 && nodes[i + type] === native) count++;
    return count;
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", on);
  }
}
export async function memoryPass({ session, page, cdp }, w, cycle) {
  const warnings = new Set(),
    ids = await identity(session, page);
  const sample = () => snapshot(cdp, page, ids, warnings);
  const checkpoints = {},
    metrics = {};
  if (w.operation === "leak") {
    for (let i = 0; i < protocol.leakWarmup; i++) await cycle();
    checkpoints[0] = await sample();
    for (let n = 1; n <= protocol.leakCycles; n++) {
      await cycle();
      if (protocol.checkpoints.includes(n)) checkpoints[n] = await sample();
      else if (n % 10 === 0) await gc(cdp);
    }
    const slope = Object.entries(checkpoints).map(([n, s]) => [Number(n), s.jsHeapRetainedBytes]);
    metrics.leakSlopeBytesPerCycle = theilSen(slope);
    metrics.leakDeltaBytes = delta(checkpoints[0], checkpoints[100], "jsHeapRetainedBytes");
    metrics.domNodeDelta = delta(checkpoints[0], checkpoints[100], "domNodes");
  } else {
    checkpoints.blank = await sample();
    await page.evaluate(() => window.ref.prepare());
    checkpoints.fixture = await sample();
    await page.evaluate(() => window.ref.mount());
    checkpoints.mounted = await sample();
    for (const k of [
      "jsHeapRetainedBytes",
      "backingStorageBytes",
      "domNodes",
      "eventListeners",
      "canvasBackingBytes",
      "rendererPssBytes",
      "gpuPssBytes",
    ])
      metrics[k] = delta(checkpoints.fixture, checkpoints.mounted, k);
  }
  // Potentially intrusive heap snapshots and UA memory never precede retained-heap samples.
  let detachedNativeNodes = null,
    uaMemoryBytes = null;
  try {
    detachedNativeNodes = await detachCount(cdp);
  } catch (e) {
    warnings.add(e.message);
  }
  try {
    uaMemoryBytes = await page.evaluate(async () => {
      if (!crossOriginIsolated || !performance.measureUserAgentSpecificMemory)
        throw new Error("UA-specific memory unavailable");
      return await Promise.race([
        performance.measureUserAgentSpecificMemory().then((m) => m.bytes),
        new Promise((_, no) => setTimeout(() => no(new Error("UA-specific memory timeout")), 3000)),
      ]);
    });
  } catch (e) {
    warnings.add(e.message);
  }
  return { metrics, checkpoints, warnings: [...warnings], detachedNativeNodes, uaMemoryBytes };
}
