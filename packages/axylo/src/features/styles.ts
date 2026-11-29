// axylo/features/styles: opt-in stylesheet adoption for pages that do not load axylo/style.css themselves.
// Adopt-only (CSP-safe, no <style> element) and idempotent per document; nothing runs at import time.
import { AXYLO_CSS } from '../theme/css.js';
import type { FeaturePlugin } from '../shell/contracts.js';

const sheets = new WeakMap<Document, CSSStyleSheet>();

/** Adopts the Axylo stylesheet into `doc` once; returns false where constructable sheets are unavailable. */
export function installStyles(doc: Document = document): boolean {
  if (sheets.has(doc)) return true;
  const Sheet = doc.defaultView?.CSSStyleSheet;
  if (!Sheet || !('adoptedStyleSheets' in doc)) return false;
  const sheet = new Sheet();
  sheet.replaceSync(AXYLO_CSS);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  sheets.set(doc, sheet);
  return true;
}

export function styles(): FeaturePlugin<{ readonly element: HTMLElement }, void, 'styles'> {
  return { id: 'styles', setup: (host) => { installStyles(host.element.ownerDocument); } };
}
