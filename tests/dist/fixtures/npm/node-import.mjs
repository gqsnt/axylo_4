// Plain Node, no DOM globals (spec DX8): import the packed package by name from this fixture and verify
// no DOM globals are touched at import time, all vNext exports are present, and calling a chart without
// a DOM element throws. Prints one JSON line.
// Run by tests/dist/node.test.ts, with and without --conditions=development.
const domGlobals = ['window', 'document', 'navigator', 'HTMLElement', 'ResizeObserver', 'requestAnimationFrame']
  .filter(name => name in globalThis);
const before = new Set(Object.getOwnPropertyNames(globalThis));

const resolved = import.meta.resolve('axylo');
const axylo = await import('axylo');
const addedGlobals = Object.getOwnPropertyNames(globalThis).filter(name => !before.has(name));

const data = { x: [1, 2, 3], series: [{ name: 'A', values: [10, 20, 30] }] };

let missingTarget = null;
try {
  axylo.line(null, { label: 'T', data });
} catch (error) {
  missingTarget = String(error?.message ?? error);
}

console.log(JSON.stringify({ domGlobals, resolved, exports: Object.keys(axylo).sort(), addedGlobals, missingTarget }));
