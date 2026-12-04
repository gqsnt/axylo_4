export function elementRoot(element: Element): Document | ShadowRoot {
  const root = element.getRootNode?.();
  return root?.nodeType === 11 && "host" in root ? (root as ShadowRoot) : element.ownerDocument;
}
