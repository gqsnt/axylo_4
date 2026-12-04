// Inline SVG figures. Every ratio drawn here is Axylo / Peer (left of parity = Axylo faster).
import {
  ARMS,
  FOREST_MAX,
  FOREST_MIN,
  FOREST_TICKS,
  HARD_WORKLOADS,
  PHASES,
  coldStartupMs,
  esc,
  fmtBytes,
  fmtMs,
  fmtRatio,
  fmtValue,
  forestX,
  lineBundle,
  mark,
  outcome,
  ratioLabel,
  ratioTitle,
  SIZE_SCOPES,
  UNRANKED,
} from "./shared.mjs";

const f = (n) => n.toFixed(1);
const svg = (cls, w, h, label, body) =>
  `<svg class="fig ${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMinYMin meet">${body}</svg>`;
const text = (x, y, s, cls = "", anchor = "start") =>
  `<text x="${f(x)}" y="${f(y)}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`;

export function statusPill(cell) {
  if (!cell)
    return `<span class="pill pill-missing" title="No case in this receipt">Missing</span>`;
  if (cell.status === "timeout")
    return `<span class="pill pill-timeout" title="${esc(cell.reason)}">Timeout</span>`;
  if (cell.status === "out-of-scope")
    return `<span class="pill pill-scope" title="${esc(cell.reason)}">Out of scope</span>`;
  if (cell.status !== "ok")
    return `<span class="pill pill-missing" title="${esc(cell.reason)}">${esc(cell.status)}</span>`;
  return "";
}
const statusWord = (cell) =>
  !cell
    ? "missing"
    : cell.status === "ok"
      ? "no paired ratio"
      : cell.status + (cell.reason ? ": " + cell.reason : "");

/* 1. Overview: grouped log-scale forest plot */
export function forest(model, lensId) {
  const L = model.lens(lensId);
  const W = 1000;
  const x0 = 220;
  const x1 = 640;
  const X = (r) => forestX(r, x0, x1 - x0);
  let y = 40;
  const rows = [];
  for (const g of model.groups) {
    rows.push(text(8, y + 4, g.label.toUpperCase(), "f-group"));
    y += 20;
    for (const w of model.workloads.filter((x) => x.group === g.id)) {
      const r = model.row(lensId, w, w.primary);
      const rated = r.peers.filter((p) => Number.isFinite(p.ratio?.ratio) && p.ratio.ratio > 0);
      // The tightest peer is the one closest to (or furthest ahead of) Axylo: the largest ratio.
      // Unranked pairs (0% hover, noise floor) stay visible as hollow marks but never headline.
      const tight = rated
        .filter((p) => p.outcome !== "none")
        .reduce((a, p) => (!a || p.ratio.ratio > a.ratio.ratio ? p : a), null);
      const idle =
        rated.find((p) => p.unranked === "hover") ??
        rated.find((p) => p.unranked === "noise") ??
        rated.find((p) => p.unranked);
      const parts = [
        `<rect class="f-hit" x="0" y="${y - 12}" width="${W}" height="24" rx="4"/>`,
        text(8, y + 4, w.id, "f-name"),
      ];
      for (const p of rated) {
        const hot = p === tight;
        const v = p.ratio.ratio;
        const title =
          ratioTitle(v, p.peer) + (p.unranked ? " · " + UNRANKED[p.unranked].title : "");
        const off = v < FOREST_MIN || v > FOREST_MAX;
        if (hot && p.ratio.ci95)
          parts.push(
            `<line class="f-ci" x1="${f(X(p.ratio.ci95[0]))}" x2="${f(X(p.ratio.ci95[1]))}" y1="${y}" y2="${y}" stroke="${ARMS[p.peer].color}"/>`,
          );
        if (off) {
          const left = v < FOREST_MIN;
          const ax = left ? x0 - 6 : x1 + 6;
          parts.push(
            `<path class="f-over" d="M${ax} ${y}l${left ? 7 : -7} -4v8z" fill="${p.hollow ? "var(--panel)" : ARMS[p.peer].color}" stroke="${ARMS[p.peer].color}"><title>${esc(title)}</title></path>`,
            hot
              ? text(
                  left ? x0 + 6 : x1 - 6,
                  y - 5,
                  fmtRatio(v),
                  "f-overtxt",
                  left ? "start" : "end",
                )
              : "",
          );
        } else
          parts.push(
            `<g><title>${esc(title)}</title>${mark(p.peer, X(v), y, hot ? 5.5 : 4.2, { hollow: p.hollow, opacity: hot ? 1 : 0.5 })}</g>`,
          );
      }
      let read;
      let cls = "none";
      if (!tight) {
        const all = [r.ax, ...r.peers];
        const bad =
          all.find((a) => !a.cell || (a.cell.status !== "ok" && !a.cell.stub)) ??
          all.find((a) => a.cell?.stub);
        read = idle
          ? `${UNRANKED[idle.unranked].pill} · not ranked`
          : bad
            ? statusWord(bad.cell)
            : "no paired ratio";
        if (L.kind === "1v1" && idle && !["hover", "noise"].includes(idle.unranked))
          read = `${fmtValue(r.ax.stat?.v, r.unit)} vs ${fmtValue(idle.stat?.v, r.unit)} · ${ratioLabel(idle.ratio.ratio)} · ${read}`;
      } else {
        cls = tight.outcome;
        const lab = ratioLabel(tight.ratio.ratio);
        read =
          L.kind === "1v1"
            ? `${fmtValue(r.ax.stat?.v, r.unit)} vs ${fmtValue(tight.stat?.v, r.unit)} · ${lab}`
            : `${lab} vs ${ARMS[tight.peer].label}`;
        if (idle) read += ` · ${ARMS[idle.peer].label} ${UNRANKED[idle.unranked].pill}`;
        const bad = r.peers.find((p) => p.cell && p.cell.status !== "ok" && !p.cell.stub);
        if (bad) read += ` · ${ARMS[bad.peer].label} ${bad.cell.status}`;
      }
      parts.push(text(x1 + 26, y + 4, read, "f-read o-" + cls));
      rows.push(
        `<g class="f-row" tabindex="0" role="button" data-wl="${esc(w.id)}" aria-label="${esc(w.id + ": " + read)}">${parts.join("")}</g>`,
      );
      y += 24;
    }
    y += 8;
  }
  const H = y + 6;
  // The two end labels are the long ones and their neighbours sit only ~55 px away on a
  // log axis, so each is anchored outwards from the plot instead of centred on its line.
  const axis = FOREST_TICKS.map(([v, l]) => {
    const edge = v === FOREST_MIN ? -1 : v === FOREST_MAX ? 1 : 0;
    return (
      `<line class="${v === 1 ? "f-parity" : "f-grid"}" data-ratio="${v}"${v === 1 ? ' stroke-dasharray="4 3"' : ""} x1="${f(X(v))}" x2="${f(X(v))}" y1="22" y2="${H - 8}"/>` +
      text(
        X(v) - edge * 10,
        14,
        l,
        v === 1 ? "f-tick f-tick-1" : "f-tick",
        edge < 0 ? "end" : edge > 0 ? "start" : "middle",
      )
    );
  }).join("");
  return svg(
    "forest",
    W,
    H,
    `Forest plot of Axylo / Peer ratios, ${L.label} lens`,
    axis + rows.join(""),
  );
}

/* Hero micro-visualisations */
export function microRatio(r) {
  if (!(r > 0)) return `<svg class="micro" viewBox="0 0 120 14"></svg>`;
  const X = (v) => forestX(v, 4, 112);
  const c = outcome(r);
  return `<svg class="micro" viewBox="0 0 120 14" aria-hidden="true"><line x1="4" x2="116" y1="7" y2="7" class="m-track"/><line x1="${f(X(1))}" x2="${f(X(1))}" y1="1" y2="13" class="m-parity"/><line x1="${f(X(1))}" x2="${f(X(r))}" y1="7" y2="7" class="m-bar o-${c}"/><circle cx="${f(X(r))}" cy="7" r="3.5" class="m-dot o-${c}"/></svg>`;
}
export function microBar(parts) {
  const max = Math.max(1, ...parts.map((p) => p.v ?? 0));
  return (
    `<svg class="micro" viewBox="0 0 120 ${parts.length * 6 + 2}" aria-hidden="true">` +
    parts
      .map(
        (p, i) =>
          `<rect x="0" y="${i * 6 + 1}" height="4" rx="2" width="${f(Math.max(1.5, ((p.v ?? 0) / max) * 120))}" fill="${p.color}"/>`,
      )
      .join("") +
    "</svg>"
  );
}

/* 4. Phase breakdown: main-thread stack plus a separate hatched off-main bar */
export function phases(model, lensId, mode) {
  const L = model.lens(lensId);
  const W = 1000;
  const x0 = 250;
  const mainW = 430;
  const gx = 760;
  const gW = 150;
  let y = 30;
  const out = [
    `<defs><pattern id="hatch-${lensId}-${mode}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#f59e0b" opacity=".25"/><line x1="0" y1="0" x2="0" y2="6" stroke="#f59e0b" stroke-width="2.5"/></pattern></defs>`,
    text(
      x0,
      14,
      mode === "abs" ? "Main thread (ms, additive)" : "Main thread (% of main CPU)",
      "f-tick",
    ),
    text(gx, 14, "Off-main / GPU (concurrent, not additive)", "f-tick"),
  ];
  const list = HARD_WORKLOADS.map((id) => model.workloads.find((w) => w.id === id)).filter(Boolean);
  for (const w of list) {
    const arms = L.arms.map((arm) => {
      const c = model.cell(lensId, w.id, arm);
      const ph = PHASES.map((p) => model.stat(c, p.id)?.v ?? 0);
      return {
        arm,
        c,
        ph,
        sum: ph.reduce((a, b) => a + b, 0),
        off: model.stat(c, "offMainCpuMs")?.v ?? null,
      };
    });
    const maxMain = Math.max(1e-9, ...arms.map((a) => a.sum));
    const maxOff = Math.max(1e-9, ...arms.map((a) => a.off ?? 0));
    out.push(
      `<g class="f-row" tabindex="0" role="button" data-wl="${esc(w.id)}"><rect class="f-hit" x="0" y="${y - 12}" width="${W}" height="${arms.length * 18 + 10}" rx="4"/>${text(8, y + 4, w.id, "f-name")}`,
    );
    for (const a of arms) {
      out.push(text(x0 - 8, y + 4, ARMS[a.arm].glyph + " " + ARMS[a.arm].label, "f-arm", "end"));
      if (!a.c || a.c.status !== "ok" || !a.sum) {
        out.push(text(x0, y + 4, statusWord(a.c), "f-read o-none"));
      } else {
        let x = x0;
        const scale = mode === "abs" ? mainW / maxMain : mainW / a.sum;
        PHASES.forEach((p, i) => {
          const w2 = a.ph[i] * scale;
          out.push(
            `<rect x="${f(x)}" y="${y - 6}" width="${f(Math.max(0, w2))}" height="12" fill="${p.color}"><title>${esc(p.label + ": " + fmtMs(a.ph[i]) + " (" + ((a.ph[i] / a.sum) * 100).toFixed(0) + "%)")}</title></rect>`,
          );
          x += w2;
        });
        out.push(text(x + 6, y + 4, fmtMs(a.sum), "f-num"));
        if (a.off != null) {
          const gw = Math.max(1, (a.off / maxOff) * gW);
          out.push(
            `<rect class="offmain" x="${gx}" y="${y - 6}" width="${f(gw)}" height="12" fill="url(#hatch-${lensId}-${mode})" stroke="#f59e0b" stroke-width=".6"><title>Off-main / GPU: ${esc(fmtMs(a.off))}</title></rect>`,
            text(gx + gw + 6, y + 4, fmtMs(a.off), "f-num"),
          );
        }
      }
      y += 18;
    }
    out.push("</g>");
    y += 12;
  }
  return svg(
    "phases",
    W,
    y,
    `Phase breakdown (${mode === "abs" ? "absolute ms" : "normalized"}), ${L.label} lens`,
    out.join(""),
  );
}

/* 5a. Memory lollipops: three panels sharing the same arm rows */
export function lollipops(model, lensId) {
  const L = model.lens(lensId);
  const panels = [
    { id: "jsHeapRetainedBytes", label: "Retained JS Heap" },
    { id: "rendererPssBytes", label: "Renderer PSS Δ", signed: true },
    { id: "canvasBackingBytes", label: "Estimated Canvas Backing", ring: true },
  ];
  const W = 1000;
  const pw = 290;
  const H = 40 + L.arms.length * 28;
  const out = [];
  panels.forEach((p, i) => {
    const px = 90 + i * (pw + 15);
    const vals = L.arms.map(
      (arm) => model.stat(model.cell(lensId, "memory-24x-line", arm), p.id)?.v ?? null,
    );
    const lo = Math.min(0, ...vals.filter((v) => v != null));
    const hi = Math.max(1, ...vals.filter((v) => v != null));
    const X = (v) => px + 10 + ((v - lo) / (hi - lo)) * (pw - 110);
    out.push(
      text(px + 10, 14, p.label, "f-group"),
      `<line class="f-parity lp-zero" x1="${f(X(0))}" x2="${f(X(0))}" y1="22" y2="${H - 6}"><title>0 baseline</title></line>`,
      text(X(0), H, "0", "f-tick", "middle"),
    );
    L.arms.forEach((arm, j) => {
      const y = 38 + j * 28;
      if (i === 0) out.push(text(4, y + 4, ARMS[arm].glyph + " " + ARMS[arm].label, "f-arm"));
      const v = vals[j];
      if (v == null) return out.push(text(px + 14, y + 4, "—", "f-read o-none"));
      const zero = p.ring && v === 0;
      const label = zero ? "0 B (SVG)" : fmtBytes(v, { signed: !!p.signed });
      out.push(
        `<line class="lp-stem${v < 0 ? " lp-neg" : ""}" x1="${f(X(0))}" x2="${f(X(v))}" y1="${y}" y2="${y}" stroke="${ARMS[arm].color}"/>`,
        zero
          ? `<circle class="lp-ring" cx="${f(X(0))}" cy="${y}" r="7" fill="none" stroke="#34d399" stroke-width="2.2"/>`
          : mark(arm, X(v), y, 5.5),
        text(
          Math.max(X(v), X(0)) + 12,
          y + 4,
          label,
          "f-num" + (zero ? " o-win" : v < 0 ? " lp-negtxt" : ""),
        ),
      );
    });
  });
  return svg(
    "lollipops",
    W,
    H + 4,
    "24-chart memory: retained JS heap, renderer PSS delta, canvas backing",
    out.join(""),
  );
}

/* 5b. Leak trajectory: heap growth at each checkpoint, with the null-control band */
export const LEAK_CYCLES = [0, 10, 25, 50, 75, 100];
export function leakTrajectory(c) {
  const reps = (c?.evidence?.memory ?? []).filter((r) => r.checkpoints?.["0"]);
  if (!reps.length) return null;
  return LEAK_CYCLES.map((cyc) => {
    const vs = reps
      .map((r) => r.checkpoints[cyc]?.jsHeapRetainedBytes - r.checkpoints["0"].jsHeapRetainedBytes)
      .filter(Number.isFinite);
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
  });
}
export function leakChart(model, lensId) {
  const L = model.lens(lensId);
  const id = "leak-100x-line-3x120";
  const series = L.arms
    .map((arm) => {
      const c = model.cell(lensId, id, arm);
      return { arm, c, t: leakTrajectory(c) };
    })
    .filter((s) => s.t);
  if (!series.length) return "";
  const nullT = leakTrajectory(model.cell(lensId, id, "null"));
  const W = 1000;
  const H = 300;
  const x0 = 70;
  const x1 = 690;
  const y0 = 262;
  const y1 = 20;
  const all = [...series.flatMap((s) => s.t), ...(nullT ?? []), 0].filter((v) => v != null);
  const lo = Math.min(...all);
  const hi = Math.max(...all, lo + 1);
  const X = (c) => x0 + (c / 100) * (x1 - x0);
  const Y = (v) => y0 + ((v - lo) / (hi - lo)) * (y1 - y0);
  const out = [];
  for (const c of LEAK_CYCLES)
    out.push(
      `<line class="f-grid lk-tick" x1="${f(X(c))}" x2="${f(X(c))}" y1="${y1}" y2="${y0}"/>`,
      text(X(c), y0 + 16, String(c), "f-tick", "middle"),
    );
  out.push(
    text((x0 + x1) / 2, H - 4, "create/destroy cycles", "f-tick", "middle"),
    text(x0 - 6, Y(hi) + 4, fmtBytes(hi, { signed: true }), "f-tick", "end"),
    text(x0 - 6, Y(0) + 4, "0", "f-tick", "end"),
    `<line class="f-parity" x1="${x0}" x2="${x1}" y1="${f(Y(0))}" y2="${f(Y(0))}"/>`,
  );
  if (nullT) {
    const pts = LEAK_CYCLES.map((c, i) => `${f(X(c))},${f(Y(nullT[i] ?? 0))}`);
    out.push(
      `<polygon class="lk-null" points="${pts.join(" ")} ${f(X(100))},${f(Y(0))} ${f(X(0))},${f(Y(0))}"><title>Null control band (harness floor)</title></polygon>`,
      text(X(100) + 8, Y(nullT.at(-1) ?? 0) + 4, "null control", "f-tick"),
    );
  }
  const labels = series.map((s) => ({ s, y: Y(s.t.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  // Direct labels are nudged apart so two arms ending close together stay readable.
  for (let i = 1; i < labels.length; i++)
    if (labels[i].y - labels[i - 1].y < 16) labels[i].y = labels[i - 1].y + 16;
  for (const { s, y } of labels) {
    const pts = LEAK_CYCLES.map((c, i) => (s.t[i] == null ? null : [X(c), Y(s.t[i])])).filter(
      Boolean,
    );
    const slope = model.stat(s.c, "leakSlopeBytesPerCycle")?.v;
    const dom = model.stat(s.c, "domNodeDelta")?.v;
    out.push(
      `<polyline class="lk-line" data-arm="${s.arm}" fill="none" stroke="${ARMS[s.arm].color}" stroke-width="2" points="${pts.map((p) => f(p[0]) + "," + f(p[1])).join(" ")}"/>`,
      ...pts.map((p) => mark(s.arm, p[0], p[1], 3.6)),
      text(
        x1 + 96,
        y + 4,
        `${ARMS[s.arm].glyph} ${ARMS[s.arm].label}  ${fmtValue(slope, "bytes/cycle")} · DOM Δ ${dom == null ? "—" : (dom > 0 ? "+" : "") + dom}`,
        "f-read lk-label",
      ),
    );
  }
  return svg(
    "leak",
    W,
    H,
    "100-cycle leak trajectory: retained JS heap growth per arm",
    out.join(""),
  );
}

/* 6. Retina slopegraph: baseline to Retina per arm, three panels */
export function retinaSlope(model) {
  const byArm = new Map();
  for (const p of model.retina) if (!byArm.has(p.c2.key.arm)) byArm.set(p.c2.key.arm, p);
  const backing = (c) =>
    c.visualCheck?.inventory?.canvasBackingBytes ?? model.stat(c, "canvasBackingBytes")?.v ?? null;
  const panels = [
    { label: "Off-Main GPU ms", get: (c) => model.stat(c, "offMainCpuMs")?.v ?? null, fmt: fmtMs },
    { label: "Main CPU ms", get: (c) => model.stat(c, "mainThreadCpuMs")?.v ?? null, fmt: fmtMs },
    { label: "Canvas Backing MiB", get: backing, fmt: fmtBytes },
  ];
  const W = 1000;
  const H = 250;
  const pw = 320;
  const out = [];
  panels.forEach((p, i) => {
    const px = i * (pw + 15);
    const xa = px + 70;
    const xb = px + 190;
    const rows = [...byArm].map(([arm, pair]) => ({ arm, a: p.get(pair.c1), b: p.get(pair.c2) }));
    const hi = Math.max(1e-9, ...rows.flatMap((r) => [r.a ?? 0, r.b ?? 0]));
    const Y = (v) => 222 - (v / hi) * 180;
    out.push(
      text(px + 8, 14, p.label, "f-group"),
      text(xa, 242, model.baselineDpr == null ? "—" : model.baselineDpr + "×", "f-tick", "middle"),
      text(xb, 242, model.retinaDpr == null ? "—" : model.retinaDpr + "×", "f-tick", "middle"),
      `<line class="f-grid" x1="${xa}" x2="${xa}" y1="30" y2="226"/><line class="f-grid" x1="${xb}" x2="${xb}" y1="30" y2="226"/>`,
    );
    const labs = rows
      .filter((r) => r.a != null && r.b != null)
      .map((r) => ({ r, y: Y(r.b) }))
      .sort((a, b) => a.y - b.y);
    for (let k = 1; k < labs.length; k++)
      if (labs[k].y - labs[k - 1].y < 14) labs[k].y = labs[k - 1].y + 14;
    for (const { r, y } of labs) {
      const mult = r.a > 0 ? fmtRatio(r.b / r.a) : r.b === 0 ? "0 B → 0 B" : "new";
      out.push(
        `<line class="rt-line" data-arm="${r.arm}" x1="${xa}" x2="${xb}" y1="${f(Y(r.a))}" y2="${f(Y(r.b))}" stroke="${ARMS[r.arm].color}" stroke-width="2"><title>${esc(ARMS[r.arm].label + ": " + p.fmt(r.a) + " → " + p.fmt(r.b))}</title></line>`,
        mark(r.arm, xa, Y(r.a), 4.5, { hollow: r.a === 0 }),
        mark(r.arm, xb, Y(r.b), 4.5, { hollow: r.b === 0 }),
        text(
          xb + 12,
          y + 4,
          r.a === 0 && r.b === 0
            ? `${ARMS[r.arm].glyph} ${mult}`
            : `${ARMS[r.arm].glyph} ${p.fmt(r.b)} · ${mult}`,
          "f-num",
        ),
      );
    }
  });
  return svg(
    "retina",
    W,
    H,
    `Retina scaling from DPR ${model.baselineDpr ?? "—"} to DPR ${model.retinaDpr ?? "—"}: off-main GPU, main CPU, canvas backing`,
    out.join(""),
  );
}

/* 7. Bundle: transfer-size bars with a V8 cold compile+evaluate dot track */
export function bundleFigure(model, lensId, recipes, scope = model.defaultScope) {
  const L = model.lens(lensId);
  const W = 1000;
  const x0 = 250;
  const bw = 400;
  const vx = 760;
  const vw = 170;
  const rows = recipes.flatMap((rc) =>
    L.arms.map((arm) => {
      const lean =
        scope === "consumer" &&
        arm === "axylo" &&
        (rc.label === "Mixed Dashboard" || rc.label === "Specialty");
      const config = lean ? "lean" : L.spec.recipes[arm];
      const s =
        rc.label === "Line"
          ? lineBundle(model, L, arm, scope)
          : rc.groups.map((group) => model.sizeFor(arm, config, group, scope)).find(Boolean);
      return { rc, arm, s, lean, v: coldStartupMs(s) };
    }),
  );
  const maxB = Math.max(1, ...rows.map((r) => r.s?.totalGzipBytes ?? 0));
  const maxV = Math.max(1e-9, ...rows.map((r) => r.v ?? 0));
  const out = [
    text(x0, 14, "Transfer size (JS + CSS, gzip)", "f-tick"),
    text(vx, 14, "V8 cold compile + evaluate", "f-tick"),
  ];
  let y = 34;
  for (const rc of recipes) {
    out.push(text(8, y + 4, rc.label, "f-name"));
    for (const r of rows.filter((x) => x.rc === rc)) {
      out.push(
        text(
          x0 - 8,
          y + 4,
          ARMS[r.arm].glyph + " " + ARMS[r.arm].label + (r.lean && r.s ? " · lean" : ""),
          "f-arm",
          "end",
        ),
      );
      if (!r.s) out.push(text(x0, y + 4, "no bundle for this recipe", "f-read o-none"));
      else {
        const w = Math.max(2, (r.s.totalGzipBytes / maxB) * bw);
        out.push(
          `<rect class="bn-bar" x="${x0}" y="${y - 6}" width="${f(w)}" height="12" rx="2" fill="${ARMS[r.arm].color}"><title>${esc(`${fmtBytes(r.s.totalGzipBytes)} gzip · ${fmtBytes(r.s.totalBrotliBytes)} brotli · artifact ${r.s.artifactHash.slice(0, 10)}`)}</title></rect>`,
          text(x0 + w + 6, y + 4, fmtBytes(r.s.totalGzipBytes), "f-num"),
          `<line class="m-track" x1="${vx}" x2="${vx + vw}" y1="${y}" y2="${y}"/>`,
          r.v == null ? "" : mark(r.arm, vx + (r.v / maxV) * vw, y, 4.5),
          text(vx + vw + 10, y + 4, fmtMs(r.v), "f-num"),
        );
      }
      y += 18;
    }
    y += 10;
  }
  return svg(
    "bundle",
    W,
    y,
    `Transfer size and V8 cold startup, ${SIZE_SCOPES[scope]}, ${L.label} lens`,
    out.join(""),
  );
}
