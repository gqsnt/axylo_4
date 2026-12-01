import { chromium } from "playwright-core";
import { cpus, arch, platform, release, totalmem, loadavg } from "node:os";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { state } from "./worktree.mjs";
import { profiles } from "../spec/v2/manifest.mjs";

const read = async (p) => (await readFile(p, "utf8")).trim();
const optional = async (fn) => {
  try {
    return await fn();
  } catch {
    return null;
  }
};
const exec = promisify(execFile);
const chrome = "/usr/bin/google-chrome";
export async function machine(packages) {
  const hash = createHash("sha256");
  for await (const part of createReadStream("/opt/google/chrome/chrome")) hash.update(part);
  const version = (await exec(chrome, ["--version"])).stdout.trim();
  if (!/\b158\./.test(version)) throw new Error("Chrome 158 required: " + version);
  return {
    os: platform(),
    arch: arch(),
    kernel: release(),
    cpu: cpus()[0].model,
    logicalCpus: cpus().length,
    ramBytes: totalmem(),
    node: process.version,
    zlib: process.versions.zlib,
    brotli: process.versions.brotli,
    chrome: { version, sha256: hash.digest("hex") },
    packages,
    profiles: {},
    governor: await optional(() => read("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor")),
    noTurbo: await optional(() => read("/sys/devices/system/cpu/intel_pstate/no_turbo")),
  };
}
export async function telemetry() {
  return {
    loadAverage: loadavg(),
    gpuPstate: await optional(async () =>
      (
        await exec("nvidia-smi", ["--query-gpu=pstate", "--format=csv,noheader"], { timeout: 3000 })
      ).stdout.trim(),
    ),
  };
}
function expand(list) {
  return list.split(",").flatMap((range) => {
    const [a, b] = range.split("-").map(Number);
    return Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i);
  });
}

export function admit(name, gpu, probe) {
  const p = profiles[name],
    software = name === "software-cpu";
  if (!p || probe.dpr !== p.dpr || probe.backing !== p.dpr * probe.css)
    throw new Error("DPR calibration mismatch: " + name);
  const features = gpu.featureStatus ?? {};
  for (const key of ["2d_canvas", "gpu_compositing", "rasterization"]) {
    const status = features[key] ?? "missing";
    if (
      !(software
        ? /software|disabled|unavailable/.test(status)
        : /^enabled(?:$|_)/.test(status) && !/software/.test(status))
    )
      throw new Error(name + " " + key + "=" + status);
  }
  if (
    software
      ? !/swiftshader/i.test(probe.renderer)
      : !(
          /ANGLE/i.test(probe.renderer) &&
          /NVIDIA/i.test(probe.renderer) &&
          /OpenGL/i.test(probe.renderer) &&
          !/SwiftShader|llvmpipe/i.test(probe.renderer) &&
          gpu.devices.some((d) => d.vendorId === 0x10de || /nvidia/i.test(d.vendorString))
        )
  ) {
    throw new Error(name + " renderer mismatch: " + probe.renderer);
  }
}
export async function newPage(browser, name) {
  const p = profiles[name];
  const context = await browser.newContext({
    deviceScaleFactor: p.dpr,
    viewport: p.viewport,
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage(),
      cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: p.cpuRate });
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    return { page, cdp, context };
  } catch (e) {
    await context.close();
    throw e;
  }
}

export async function launchProfile(name) {
  const p = profiles[name];
  await mkdir(state, { recursive: true });
  // Playwright creates its automatic user-data-dir and artifacts under os.tmpdir().
  const scratch =
    process.env.TMPDIR?.startsWith("/tmp/") || !process.env.TMPDIR || process.env.TMPDIR === "/tmp"
      ? state
      : process.env.TMPDIR;
  await mkdir(scratch, { recursive: true });
  process.env.TMPDIR = scratch;
  const dir = await mkdtemp(join(scratch, "ref-chrome-"));
  let browser;
  try {
    const allowed = expand(
      (await read("/proc/self/status")).match(/^Cpus_allowed_list:\s*([\d,-]+)/m)[1],
    );
    const hybrid = await optional(() => read("/sys/devices/cpu_core/cpus"));
    const affinity = (hybrid ? expand(hybrid).filter((c) => allowed.includes(c)) : allowed).join(
      ",",
    );
    if (!affinity || (!hybrid && /13600K/.test(cpus()[0].model)))
      throw new Error("Cannot identify allowed performance cores");
    const launcher = join(dir, "launch.sh");
    await writeFile(
      launcher,
      "#!/bin/sh\nexec /usr/bin/taskset -c " + affinity + " " + chrome + ' "$@"\n',
      { mode: 0o700 },
    );
    browser = await chromium.launch({
      executablePath: launcher,
      headless: true,
      args: [
        "--enable-automation",
        ...(name === "software-cpu" ? [] : ["--enable-gpu", "--ignore-gpu-blocklist"]),
        ...p.args,
      ],
      env: { ...process.env, TMPDIR: dir, XDG_CACHE_HOME: dir },
      downloadsPath: dir,
    });
    const session = await browser.newBrowserCDPSession();
    const version = await session.send("Browser.getVersion");
    if (!/^Chrome\/158\./.test(version.product) && !/^HeadlessChrome\/158\./.test(version.product))
      throw new Error("Unexpected browser: " + version.product);
    const { gpu } = await session.send("SystemInfo.getInfo");
    const { arguments: actualArgs } = await session.send("Browser.getBrowserCommandLine");
    const { page, context } = await newPage(browser, name);
    let probe;
    try {
      probe = await page.evaluate(async () => {
        const c = document.createElement("canvas"),
          css = 100;
        c.style.width = css + "px";
        c.width = css * devicePixelRatio;
        document.body.append(c);
        const gl = c.getContext("webgl"),
          ext = gl?.getExtension("WEBGL_debug_renderer_info");
        const text = document.createElement("canvas").getContext("2d");
        text.font = "12px system-ui";
        const fontWidths = ["0123456789", "Wim", "Δ軸"].map((s) =>
          String(text.measureText(s).width),
        );
        const times = [];
        for (let i = 0; i < 12; i++)
          times.push(await new Promise((resolve) => requestAnimationFrame(resolve)));
        return {
          fontWidths,
          dpr: devicePixelRatio,
          css: c.getBoundingClientRect().width,
          backing: c.width,
          renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "",
          intervals: times.slice(1).map((t, i) => t - times[i]),
        };
      });
    } finally {
      await context.close();
    }
    admit(name, gpu, probe);
    const record = {
      ...p,
      args: actualArgs
        .filter((a) => a.startsWith("--"))
        .map((a) => (a.startsWith("--user-data-dir=") ? "--user-data-dir=<fresh>" : a)),
      fontWidths: probe.fontWidths,
      affinity,
      renderer: probe.renderer,
      featureStatus: gpu.featureStatus,
      devices: gpu.devices.map((d) => ({
        vendorId: d.vendorId,
        deviceId: d.deviceId,
        driverVersion: d.driverVersion ?? "",
      })),
    };
    return {
      browser,
      session,
      record,
      cadence: probe.intervals,
      async close() {
        try {
          await browser.close();
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
    };
  } catch (e) {
    try {
      await browser?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    throw e;
  }
}
