// axylo/features/styles: opt-in stylesheet adoption for pages that do not load axylo/style.css themselves.
// Adopt-only (CSP-safe, no <style> element) and idempotent per root; nothing runs at import time.
import { AXYLO_CSS } from '../theme/css.js';
import type { FeaturePlugin } from '../shell/contracts.js';

const sheets = new WeakMap<Document | ShadowRoot, CSSStyleSheet>();

/** Adopts the Axylo stylesheet into `root` (a document or shadow root); returns false where constructable sheets are unavailable. */
export function installStyles(root: Document | ShadowRoot = document): boolean {
  // The sheet must come from the root's own realm: adopting a sheet built by another window's constructor throws.
  const Sheet = ((root as ShadowRoot).ownerDocument ?? root as Document).defaultView?.CSSStyleSheet;
  if (!Sheet || !('adoptedStyleSheets' in root)) return false;
  let sheet = sheets.get(root);
  if (!sheet) {
    sheet = new Sheet();
    sheet.replaceSync(AXYLO_CSS);
    sheets.set(root, sheet);
  }
  // Re-check membership because page code may have replaced adoptedStyleSheets since the last mount.
  if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  return true;
}

export function styles(): FeaturePlugin<{ readonly element: HTMLElement }, void, 'styles'> {
  return {
    id: 'styles',
    setup: ({ element }) => {
      // A host inside a shadow tree is styled only by sheets adopted on that ShadowRoot.
      const root = element.getRootNode?.() ?? element;
      installStyles('adoptedStyleSheets' in root ? root as Document | ShadowRoot : element.ownerDocument);
    },
  };
}
