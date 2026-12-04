import { newPage } from "../runtime/browser.mjs";
import { collectTrace, slices, traceWindow } from "./trace.mjs";

export function moduleCpu(events, url, tag) {
  const { start, end } = traceWindow(events, tag);
  const relevant = slices(events).filter(
    (e) => e.pid === start.pid && e.ts >= start.ts && e.ts + e.dur <= end.ts,
  );
  const linked = (e) => {
    const vals = [...Object.values(e.args ?? {}), ...Object.values(e.args?.data ?? {})];
    return vals.includes(url);
  };
  const compile = relevant.filter((e) => e.name === "v8.compileModule" && linked(e));
  const stream = relevant.filter(
    (e) => /RunScriptStreamingTask|parseOnBackground|BackgroundCompile/.test(e.name) && linked(e),
  );
  const evaluate = relevant.filter((e) => e.name === "v8.evaluateModule" && e.tid === start.tid);
  const cold =
    compile.length === 1 &&
    !/consumeCodeCache[^,}]*true|cacheHit[^,}]*true/i.test(JSON.stringify(compile[0].args));
  const evidence = [...compile, ...stream, ...evaluate];
  // Use one clock throughout a sample even when Chrome omitted tdur on just one slice.
  const clock = evidence.every((e) => Number.isFinite(e.tdur) && e.tdur >= 0) ? "thread" : "wall";
  const duration = (e) => e[clock === "thread" ? "tdur" : "dur"] / 1000;
  return {
    v8Clock: cold ? clock : null,
    v8CompileMs: cold ? [...compile, ...stream].reduce((n, e) => n + duration(e), 0) : null,
    v8EvaluateMs: cold && evaluate.length === 1 ? duration(evaluate[0]) : null,
  };
}
export async function measureV8(browser, profile, origin, path) {
  const { page, context } = await newPage(browser, profile);
  try {
    // Navigate to inert content; staging and decoding exact bytes precede the import window.
    await page.goto(origin + path.replace(/[^/]+$/, "blank"));
    const url = await page.evaluate(async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error("Cannot stage product for V8 pass");
      return URL.createObjectURL(
        new Blob([await response.arrayBuffer()], { type: "text/javascript" }),
      );
    }, path);
    const session = await browser.newBrowserCDPSession();
    try {
      const tag = "ref-v8";
      const { events } = await collectTrace(
        session,
        () =>
          page.evaluate(
            async ({ tag, url }) => {
              performance.mark(tag + ":start");
              await import(url);
              performance.mark(tag + ":end");
            },
            { tag, url },
          ),
        [
          "blink.user_timing",
          "v8",
          "v8.execute",
          "devtools.timeline",
          "disabled-by-default-v8.compile",
        ],
      );
      return moduleCpu(events, url, tag);
    } finally {
      await session.detach();
    }
  } finally {
    await context.close();
  }
}
