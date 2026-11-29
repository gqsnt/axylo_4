// ── platform counters (untimed 'counters' probe only) ───────────────────────────────────────────
// Counts platform work a library asks for while mounting and painting: Intl formatter constructions,
// getComputedStyle calls, and document mutation records / inserted nodes. Installed just before create and removed
// before any readback, and only on a 'counters' probe page, so a timed run never runs a patched global.
export function platformCounters(win = window) {
  const counts = { intlConstructions: 0, getComputedStyleCalls: 0, docMutationRecords: 0, connectedInsertions: 0 };
  const saved = { NumberFormat: win.Intl.NumberFormat, DateTimeFormat: win.Intl.DateTimeFormat, getComputedStyle: win.getComputedStyle };
  const counted = Original => {
    // A Proxy keeps `instanceof`, statics (supportedLocalesOf) and calls without `new` behaving as the original.
    const handler = { construct(target, args, newTarget) { counts.intlConstructions++; return Reflect.construct(target, args, newTarget === proxy ? target : newTarget); }, apply(target, self, args) { counts.intlConstructions++; return Reflect.apply(target, self, args); } };
    const proxy = new Proxy(Original, handler);
    return proxy;
  };
  win.Intl.NumberFormat = counted(saved.NumberFormat);
  win.Intl.DateTimeFormat = counted(saved.DateTimeFormat);
  win.getComputedStyle = function (...args) { counts.getComputedStyleCalls++; return saved.getComputedStyle.apply(this, args); };
  const tally = records => { counts.docMutationRecords += records.length; for (const r of records) counts.connectedInsertions += r.addedNodes.length; };
  const mo = new win.MutationObserver(tally);
  mo.observe(win.document.body, { childList: true, subtree: true });
  let stopped = false;
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      tally(mo.takeRecords());
      mo.disconnect();
      win.Intl.NumberFormat = saved.NumberFormat;
      win.Intl.DateTimeFormat = saved.DateTimeFormat;
      win.getComputedStyle = saved.getComputedStyle;
    },
    /** Stops (if not yet) and returns the counters plus the static DOM / stylesheet counts read now. */
    read(stage) {
      this.stop();
      let cssRuleCount = 0, hasSelectorCount = 0;
      const visit = rules => {
        for (const rule of rules) {
          cssRuleCount++;
          if (typeof rule.selectorText === 'string' && rule.selectorText.includes(':has(')) hasSelectorCount++;
          if (rule.cssRules) visit(rule.cssRules);
        }
      };
      const sheets = [...win.document.styleSheets, ...(win.document.adoptedStyleSheets ?? [])];
      for (const sheet of sheets) { try { visit(sheet.cssRules); } catch { /* cross-origin sheet: unreadable */ } }
      const domNodes = [].concat(stage).reduce((n, el) => n + el.getElementsByTagName('*').length, 0);
      return { ...counts, domNodes, cssRuleCount, hasSelectorCount };
    },
  };
}
