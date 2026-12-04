// The inline browser script. It is written as a real function so Node parses it with the
// rest of the module; the page receives its source text.
/* eslint-disable no-undef */
export function client() {
  const doc = document;
  const body = doc.body;
  const model = JSON.parse(doc.getElementById("report-model").textContent);
  const lenses = [...doc.querySelectorAll("[role=tab][data-lens]")].map((t) => t.dataset.lens);
  const metrics = [...doc.querySelectorAll("button[data-set-metric]")].map(
    (b) => b.dataset.setMetric,
  );
  const drawer = doc.getElementById("drawer");
  const lightbox = doc.getElementById("lightbox");
  const esc = (s) =>
    String(s == null ? "" : s).replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
    );
  const num = (v) =>
    Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  const fmtRatio = (v) => (Number.isFinite(v) ? v.toFixed(3) : "—");
  const fmt = (v, unit) => {
    if (!Number.isFinite(v)) return "—";
    if (unit === "ms") return num(v) + " ms";
    if (unit === "bytes" || unit === "bytes/cycle") {
      const a = Math.abs(v);
      const s =
        a === 0
          ? "0 B"
          : a < 1024
            ? a.toFixed(0) + " B"
            : a < 1048576
              ? num(a / 1024) + " KiB"
              : num(a / 1048576) + " MiB";
      return (v < 0 ? "−" : "") + s + (unit === "bytes/cycle" ? "/cyc" : "");
    }
    return num(v) + (unit ? " " + unit : "");
  };
  function setState(lens, metric, push) {
    if (lenses.includes(lens)) body.dataset.lens = lens;
    if (metrics.includes(metric)) body.dataset.metric = metric;
    for (const t of doc.querySelectorAll("[role=tab][data-lens]")) {
      const on = t.dataset.lens === body.dataset.lens;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    }
    for (const b of doc.querySelectorAll("button[data-set-metric]"))
      b.setAttribute("aria-pressed", String(b.dataset.setMetric === body.dataset.metric));
    if (push !== false)
      history.replaceState(
        null,
        "",
        "#lens=" + body.dataset.lens + "&metric=" + body.dataset.metric,
      );
    if (!drawer.hidden && drawer.dataset.wl)
      openDrawer(
        drawer.dataset.wl,
        drawer.dataset.source === "matrix" ? body.dataset.metric : null,
      );
  }
  function fromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    setState(p.get("lens") || body.dataset.lens, p.get("metric") || body.dataset.metric, false);
  }

  function openDrawer(id, matrixMetric) {
    const lens = body.dataset.lens;
    const L = model.lenses[lens];
    const w = model.workloads.find((x) => x.id === id);
    if (!w || !L) return;
    const metric = w.group === "memory" ? w.primary : (matrixMetric ?? w.primary);
    const unit = model.units[metric] || "";
    const arms = ["axylo"]
      .concat(L.peers)
      .map((arm) => ({ arm, c: model.cells[id + "|" + arm + "|" + L.recipes[arm]] }));
    const max = Math.max(
      1e-9,
      ...arms.map((a) =>
        a.c && a.c.m[metric] ? Math.max(a.c.m[metric][0], a.c.m[metric][2] || 0) : 0,
      ),
    );
    const phases = [
      ["jsMs", "JS", "#60a5fa"],
      ["styleLayoutMs", "Style/Layout", "#c084fc"],
      ["paintCompositeMs", "Paint/Composite", "#34d399"],
      ["otherMainMs", "Other Main", "#64748b"],
    ];
    let h =
      '<h3 id="drawer-title">' +
      esc(id) +
      '</h3><p class="muted">' +
      esc(lens) +
      " lens · " +
      esc(metric) +
      " · ratios are " +
      esc(model.direction) +
      "</p>";
    const shots = [
      ...doc.querySelectorAll('#gallery figure[data-wl="' + id + '"][data-lenses~="' + lens + '"]'),
    ];
    h +=
      '<h4>Screenshots</h4><div class="d-shots">' +
      (shots.length
        ? shots
            .map(
              (s) =>
                '<figure class="stage">' +
                s.querySelector("img").outerHTML +
                "<figcaption>" +
                esc(s.dataset.cap) +
                "</figcaption></figure>",
            )
            .join("")
        : '<p class="muted">No screenshot captured for this workload.</p>') +
      "</div>";
    h += "<h4>Absolute cost with 95% CI</h4>";
    for (const a of arms) {
      const A = model.arms[a.arm];
      const s = a.c && a.c.m[metric];
      h += '<div class="d-arm"><b style="color:' + A[2] + '">' + A[1] + "</b> " + esc(A[0]);
      if (!a.c) {
        h +=
          ' <span class="pill pill-missing">Missing</span><p class="muted">No evidence in this receipt.</p></div>';
        continue;
      }
      if (a.c.s !== "ok") {
        h +=
          ' <span class="pill pill-' +
          (a.c.s === "timeout" ? "timeout" : "scope") +
          '">' +
          esc(a.c.s) +
          '</span><p class="muted">' +
          esc(a.c.r || "") +
          "</p>";
        if (a.c.s !== "partial" || !s) {
          h += "</div>";
          continue;
        }
      }
      const r =
        a.arm === "axylo" ? null : (model.ratios[lens + "|" + id + "|" + a.arm] || {})[metric];
      h +=
        ' <span class="num">' +
        fmt(s && s[0], unit) +
        (s?.[1] != null
          ? " [" + fmt(s[1], unit) + " – " + fmt(s[2], unit) + "]"
          : s
            ? " (no CI)"
            : "") +
        "</span>";
      if (r)
        h +=
          ' <span class="pill o-' +
          r.outcome +
          '" title="' +
          esc(model.direction) +
          " = " +
          fmtRatio(r.v) +
          (r.reason ? " · " + esc(r.reason) : "") +
          '">' +
          esc(r.label) +
          (r.reason ? "" : " · " + fmtRatio(r.v)) +
          "</span>";
      h +=
        '<div class="d-bar"><i style="width:' +
        (s ? Math.max(1, (s[0] / max) * 100) : 0) +
        "%;background:" +
        A[2] +
        '"></i></div>';
      const ph = phases.map((p) => (a.c.m[p[0]] ? a.c.m[p[0]][0] : 0));
      const sum = ph.reduce((x, y) => x + y, 0);
      if (sum > 0)
        h +=
          '<div class="d-stack">' +
          phases
            .map(
              (p, i) =>
                '<i title="' +
                p[1] +
                " " +
                fmt(ph[i], "ms") +
                '" style="width:' +
                (ph[i] / sum) * 100 +
                "%;background:" +
                p[2] +
                '"></i>',
            )
            .join("") +
          "</div>";
      const samples = a.c.smp[metric];
      if (samples?.length) {
        const lo = Math.min(...samples);
        const hi = Math.max(...samples);
        h +=
          '<div class="d-strip" title="raw samples (n=' +
          samples.length +
          ')">' +
          samples
            .map(
              (v) => '<i style="left:' + (hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50) + '%"></i>',
            )
            .join("") +
          "</div>";
      }
      h +=
        '<p class="muted">Bundle ' +
        fmt(a.c.gz, "bytes") +
        " gzip" +
        (a.c.vc
          ? " · visual check " +
            esc(a.c.vc[0]) +
            (a.c.vc[1] ? " (first witness ✓)" : "") +
            " · " +
            a.c.vc[2] +
            " canvas, " +
            fmt(a.c.vc[3], "bytes") +
            " backing" +
            (a.c.vc[4] != null ? " · " + a.c.vc[4] + " DOM nodes" : "")
          : "") +
        (a.c.a ? " · animated by design" : "") +
        (a.c.ap ? " · API path <code>" + esc(a.c.ap) + "</code>" : "") +
        "</p></div>";
    }
    doc.getElementById("drawer-body").innerHTML = h;
    drawer.dataset.wl = id;
    drawer.dataset.source = matrixMetric ? "matrix" : "overview";
    drawer.hidden = false;
    body.classList.add("drawer-open");
  }
  function closeAll() {
    drawer.hidden = true;
    lightbox.hidden = true;
    body.classList.remove("drawer-open");
  }

  doc.addEventListener("click", (e) => {
    const t = e.target.closest ? e.target : e.target.parentElement;
    let el;
    if ((el = t.closest("[role=tab][data-lens]"))) return setState(el.dataset.lens);
    if ((el = t.closest("button[data-set-metric]"))) return setState(null, el.dataset.setMetric);
    if ((el = t.closest("button[data-set]"))) {
      const host = el.closest("section");
      host.dataset[el.dataset.set] = el.dataset.value;
      for (const b of host.querySelectorAll('button[data-set="' + el.dataset.set + '"]'))
        b.setAttribute("aria-pressed", String(b === el));
      return;
    }
    if (t.closest("[data-close]")) return closeAll();
    if ((el = t.closest("img[data-zoom]"))) {
      lightbox.querySelector("img").src = el.src;
      lightbox.querySelector("figcaption").textContent = el.alt;
      lightbox.hidden = false;
      return;
    }
    if ((el = t.closest("th[data-sort]"))) {
      const tb = el.closest("table").tBodies[0];
      const i = el.cellIndex;
      const dir = el.dataset.dir === "asc" ? -1 : 1;
      el.dataset.dir = dir === 1 ? "asc" : "desc";
      const val = (r) => r.cells[i].dataset.v ?? r.cells[i].textContent;
      [...tb.rows]
        .sort(
          (a, b) =>
            (isNaN(val(a)) || isNaN(val(b))
              ? String(val(a)).localeCompare(String(val(b)))
              : val(a) - val(b)) * dir,
        )
        .forEach((r) => tb.appendChild(r));
      return;
    }
    if ((el = t.closest("[data-wl]")) && !el.closest("#gallery"))
      openDrawer(el.dataset.wl, el.closest(".matrix")?.dataset.metric);
  });
  doc.addEventListener("keydown", (e) => {
    if (e.target.matches("input,textarea,select") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") return closeAll();
    if (e.key === "Enter" && e.target.dataset && e.target.dataset.wl)
      return openDrawer(e.target.dataset.wl, e.target.closest(".matrix")?.dataset.metric);
    if (e.key >= "1" && e.key <= "5" && lenses[e.key - 1]) return setState(lenses[e.key - 1]);
    if (e.key === "m")
      return setState(null, metrics[(metrics.indexOf(body.dataset.metric) + 1) % metrics.length]);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (e.target.closest && !e.target.closest("[role=tablist]") && e.target !== body) return;
      const n = lenses.length;
      const next =
        lenses[(lenses.indexOf(body.dataset.lens) + (e.key === "ArrowRight" ? 1 : n - 1)) % n];
      setState(next);
      const tab = doc.querySelector('[role=tab][data-lens="' + next + '"]');
      if (e.target.closest && e.target.closest("[role=tablist]")) tab.focus();
    }
  });
  doc.getElementById("theme-toggle").addEventListener("click", () => {
    doc.documentElement.dataset.theme =
      doc.documentElement.dataset.theme === "light" ? "dark" : "light";
  });
  addEventListener("hashchange", fromHash);
  fromHash();
}

export const clientScript = "(" + client.toString() + ")();";
