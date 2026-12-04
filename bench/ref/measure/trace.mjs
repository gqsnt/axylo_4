import { once } from "node:events";

export const categories = [
  "blink.user_timing",
  "toplevel",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "cc",
  "viz",
  "graphics.pipeline",
  "gpu",
];
export async function collectTrace(session, action, includedCategories = categories) {
  await session.send("Tracing.start", {
    transferMode: "ReturnAsStream",
    streamFormat: "json",
    traceConfig: {
      includedCategories,
      excludedCategories: ["*"],
      recordMode: "recordUntilFull",
      traceBufferSizeInKb: 256 * 1024,
    },
  });
  let value, error;
  try {
    value = await action();
  } catch (e) {
    error = e;
  }
  const signal = AbortSignal.timeout(30000);
  const completed = once(session, "Tracing.tracingComplete", { signal });
  // Attach the rejection handler immediately if the transport dies during Tracing.end.
  completed.catch(() => {});
  await session.send("Tracing.end");
  const [event] = await completed;
  if (!event.stream) throw new Error("CDP trace stream missing");
  let events;
  try {
    if (event.dataLossOccurred !== false)
      throw new Error("CDP trace data lost or loss flag missing");
    const chunks = [];
    for (;;) {
      const r = await session.send("IO.read", { handle: event.stream, size: 1048576 });
      chunks.push(Buffer.from(r.data, r.base64Encoded ? "base64" : "utf8"));
      if (r.eof) break;
    }
    events = JSON.parse(Buffer.concat(chunks).toString("utf8")).traceEvents;
    if (!Array.isArray(events)) throw new Error("Missing traceEvents");
  } finally {
    await session.send("IO.close", { handle: event.stream });
  }
  if (error) throw error;
  return { value, events };
}
export function traceWindow(events, tag) {
  const marker = (s) =>
    events.filter(
      (e) => e.name === tag + ":" + s && e.cat?.split(",").includes("blink.user_timing"),
    );
  const a = marker("start"),
    b = marker("end");
  if (
    a.length !== 1 ||
    b.length !== 1 ||
    a[0].pid !== b[0].pid ||
    a[0].tid !== b[0].tid ||
    !(b[0].ts >= a[0].ts)
  )
    throw new Error("Missing or ambiguous target trace markers: " + tag);
  return { start: a[0], end: b[0] };
}
export function slices(events) {
  const result = [],
    stacks = new Map();
  for (const e of events) {
    if (e.ph === "X") {
      result.push(e);
      continue;
    }
    if (e.ph !== "B" && e.ph !== "E") continue;
    const key = e.pid + "/" + e.tid;
    if (!stacks.has(key)) stacks.set(key, []);
    const stack = stacks.get(key);
    if (e.ph === "B") stack.push(e);
    else if (stack.length) {
      const begin = stack.pop();
      result.push({
        ...begin,
        dur: e.ts - begin.ts,
        tdur: Number.isFinite(begin.tts) && Number.isFinite(e.tts) ? e.tts - begin.tts : undefined,
      });
    }
  }
  return result;
}
const classify = (name) => {
  if (
    /^(?:FunctionCall|EvaluateScript|RunMicrotasks|EventDispatch|TimerFire|FireAnimationFrame|V8\.Execute|v8\.callFunction)/.test(
      name,
    )
  )
    return "jsMs";
  if (/^(?:Layout|UpdateLayoutTree|RecalculateStyles|ParseAuthorStyleSheet)$/.test(name))
    return "styleLayoutMs";
  if (/^(?:PrePaint|Paint|CompositeLayers|Layerize|UpdateLayer|Commit)$/.test(name))
    return "paintCompositeMs";
  return null;
};
function task(e) {
  return /^(?:ThreadControllerImpl::RunTask|ThreadPool_RunTask|RunTask|TaskGraphRunner::RunTask)$/.test(
    e.name,
  );
}
// Count a union on the *thread* clock. Nested CPU slices belong to the innermost
// classified bucket. A wall fraction cannot be used to split descheduled work.
function account(events, start, end, main) {
  const changes = [],
    names = ["jsMs", "styleLayoutMs", "paintCompositeMs"];
  let roots = 0,
    incomplete = false,
    categoryGap = false;
  for (const e of events) {
    if (!(e.dur > 0) || e.ts + e.dur <= start.ts || e.ts >= end.ts) continue;
    const root = task(e),
      bucket = classify(e.name);
    if (!root && !bucket) continue;
    const hasThread = Number.isFinite(e.tts) && Number.isFinite(e.tdur) && e.tdur >= 0;
    if (!hasThread) {
      // Chrome 158 omits tdur on tiny (<50 us) IPC wakeup slices; skip negligible micro-slices instead of voiding the run.
      if (e.dur <= 50) continue;
      if (root) incomplete = true;
      else categoryGap = true;
      continue;
    }
    let a = e.tts,
      b = a + e.tdur;
    if (e.ts < start.ts || e.ts + e.dur > end.ts) {
      if (main && Number.isFinite(start.tts) && Number.isFinite(end.tts)) {
        a = Math.max(a, start.tts);
        b = Math.min(b, end.tts);
      } else {
        const overlap = Math.min(e.ts + e.dur, end.ts) - Math.max(e.ts, start.ts);
        if (overlap <= 0) continue;
        const frac = overlap / e.dur;
        b = a + e.tdur * frac;
      }
    }
    if (b <= a) continue;
    if (root) roots++;
    const slice = { root, bucket, dur: e.dur };
    changes.push([a, 1, slice], [b, -1, slice]);
  }
  changes.sort((a, b) => a[0] - b[0]);
  const active = new Set(),
    totals = Object.fromEntries(names.map((k) => [k, 0]));
  let last = 0,
    total = 0;
  for (const [clock, dir, slice] of changes) {
    if (clock > last && [...active].some((s) => s.root)) {
      const dt = (clock - last) / 1000;
      total += dt;
      let inner = null;
      for (const s of active) if (s.bucket && (!inner || s.dur < inner.dur)) inner = s;
      if (inner) totals[inner.bucket] += dt;
    }
    if (dir === 1) active.add(slice);
    else active.delete(slice);
    last = clock;
  }
  return {
    total: roots && !incomplete ? total : null,
    incomplete,
    buckets:
      !roots || incomplete || categoryGap
        ? Object.fromEntries(names.map((k) => [k, null]))
        : totals,
  };
}
function presentation(events, start, end, layerTreeId) {
  // A DrawFrame or SwapBuffers timestamp alone is not presentation feedback.
  // Require an explicit renderer-owned layer tree -> submission token -> display timestamp.
  const relevant = events.filter((e) => e.ts >= start.ts && e.ts <= end.ts);
  const data = (e) => e.args?.data ?? e.args ?? {};
  const layer = (e) => data(e).layerTreeId ?? data(e).layer_tree_id;
  const token = (e) => data(e).frame_token ?? data(e).frameToken;
  const draws = relevant.filter(
    (e) =>
      e.pid === start.pid &&
      layer(e) === layerTreeId &&
      layerTreeId !== undefined &&
      /SubmitCompositorFrame/.test(e.name) &&
      token(e) !== undefined,
  );
  // A frame sink scopes the token. Token values alone repeat across sinks.
  const sink = (e) => JSON.stringify(data(e).frame_sink_id ?? data(e).frameSinkId);
  const times = [];
  for (const draw of draws) {
    if (!sink(draw)) continue;
    const matches = relevant.filter(
      (e) =>
        e.ts >= draw.ts &&
        /^(?:FramePresented|DidPresentCompositorFrame)$/.test(e.name) &&
        token(e) === token(draw) &&
        sink(e) === sink(draw),
    );
    if (matches.length === 1) times.push(matches[0].ts);
  }
  const frames = new Map();
  for (const e of relevant) {
    const d = data(e),
      seq = d.frameSeqId ?? d.sequence_number;
    if (
      e.pid !== start.pid ||
      layer(e) !== layerTreeId ||
      layerTreeId === undefined ||
      seq === undefined
    )
      continue;
    if (["BeginFrame", "DroppedFrame"].includes(e.name)) {
      const f = frames.get(seq) ?? new Set();
      f.add(e.name);
      frames.set(seq, f);
    }
  }
  const values = [...frames.values()];
  return {
    criticalPathMs: times.length === 1 ? (times[0] - start.ts) / 1000 : null,
    droppedFramePct:
      values.length && values.every((f) => f.has("BeginFrame"))
        ? (100 * values.filter((f) => f.has("DroppedFrame")).length) / values.length
        : null,
  };
}
export function extractTrace(events, tag, frameId) {
  const { start, end: confirmed } = traceWindow(events, tag);
  // The two subsequent quiet frames confirm the last settled candidate retrospectively.
  const end =
    events
      .filter(
        (e) =>
          e.pid === start.pid &&
          e.tid === start.tid &&
          e.cat?.split(",").includes("blink.user_timing") &&
          e.name === tag + ":settled-frame" &&
          e.ts >= start.ts &&
          e.ts <= confirmed.ts,
      )
      .sort((a, b) => b.ts - a.ts)[0] ?? confirmed;
  const threads = new Map(),
    gpu = new Set();
  for (const e of events) {
    if (e.ph === "M" && e.name === "thread_name") threads.set(e.pid + "/" + e.tid, e.args.name);
    if (
      e.ph === "M" &&
      e.name === "process_name" &&
      /GPU Process|Gpu Process|^GPU$/i.test(e.args.name)
    )
      gpu.add(e.pid);
  }
  if (threads.get(start.pid + "/" + start.tid) !== "CrRendererMain")
    throw new Error("Trace marker is not on CrRendererMain");
  const groups = new Map();
  for (const e of slices(events)) {
    const k = e.pid + "/" + e.tid;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  // Clip or reject incomplete work; wall elapsed slices are evidence only.
  const elapsedMain = (groups.get(start.pid + "/" + start.tid) ?? [])
    .filter(task)
    .map((e) => [Math.max(start.ts, e.ts), Math.min(end.ts, e.ts + e.dur)])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let elapsed = 0,
    edge = -Infinity;
  for (const [a, b] of elapsedMain) {
    elapsed += Math.max(0, b - Math.max(a, edge));
    edge = Math.max(edge, b);
  }
  const main = account(groups.get(start.pid + "/" + start.tid) ?? [], start, end, true);
  let off = 0,
    compositor = false,
    raster = false,
    gpuCpu = false,
    unknown = false;
  for (const [k, ev] of groups) {
    const pid = ev[0].pid,
      name = threads.get(k) ?? "";
    const comp = pid === start.pid && /^Compositor(?:$|TileWorker)/.test(name);
    const ras =
      pid === start.pid &&
      (name.includes("CompositorTileWorker") || ev.some((e) => /RasterTask/.test(e.name)));
    if (!comp && !ras && !gpu.has(pid)) continue;
    const measured = account(ev, start, end, false);
    if (measured.total === null) {
      if (measured.incomplete) unknown = true;
      continue;
    }
    // Shared ThreadPool workers can also do non-raster tasks. Only include a dedicated
    // worker or an interval containing raster tasks exclusively.
    if (
      ras &&
      !comp &&
      ev.some(
        (e) =>
          task(e) &&
          e.ts >= start.ts &&
          e.ts < end.ts &&
          !ev.some(
            (r) => /RasterTask/.test(r.name) && r.ts >= e.ts && r.ts + r.dur <= e.ts + e.dur,
          ),
      )
    ) {
      continue;
    }
    off += measured.total;
    compositor ||= comp;
    raster ||= ras;
    gpuCpu ||= gpu.has(pid);
  }
  const layers = new Set(
    events
      .filter(
        (e) =>
          e.pid === start.pid &&
          e.name === "SetLayerTreeId" &&
          frameId &&
          e.args?.data?.frame === frameId,
      )
      .map((e) => e.args.data.layerTreeId),
  );
  const first = events.filter(
    (e) =>
      e.pid === start.pid &&
      e.tid === start.tid &&
      e.cat?.split(",").includes("blink.user_timing") &&
      e.name === tag + ":first-data" &&
      e.ts >= start.ts &&
      e.ts <= end.ts,
  );
  const firstDataCpuMs =
    first.length === 1
      ? account(groups.get(start.pid + "/" + start.tid) ?? [], start, first[0], true).total
      : null;
  const offMainCpuMs = (compositor || raster || gpuCpu) && !unknown ? off : null;
  const buckets = Object.values(main.buckets);
  return {
    mainThreadTaskElapsedMs: elapsedMain.length ? elapsed / 1000 : null,
    mainThreadCpuMs: main.total,
    ...main.buckets,
    otherMainMs:
      main.total !== null && buckets.every(Number.isFinite)
        ? Math.max(0, main.total - buckets.reduce((sum, n) => sum + n, 0))
        : null,
    offMainCpuMs,
    firstDataCpuMs,
    totalCpuMs: main.total !== null && offMainCpuMs !== null ? main.total + offMainCpuMs : null,
    ...presentation(events, start, end, layers.size === 1 ? [...layers][0] : undefined),
  };
}
