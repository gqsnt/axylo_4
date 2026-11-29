/**
 * The core consumer of flavours.browser.test.ts: mounts two charts and triggers an error-severity
 * diagnostic (AX199 via invalid xDomain on update) so we can verify `__DEV__` includes diagnostic
 * messages in development builds and strips them in production builds while preserving `code` and `severity`.
 */
type Make = (target: HTMLElement, options: Record<string, unknown>, extra?: { features?: readonly unknown[] }) => {
  update(next: Record<string, unknown>): void;
  diagnostics(): readonly { code: string; severity: string; message?: string }[];
};
export function run(A: { line: Make; tooltip: () => unknown }): void {
  const w = window as unknown as Record<string, unknown>;
  const data = { x: [1, 2, 3], series: [{ name: 'Counts', values: [12, 15, 9] }] };
  const clean = A.line(document.getElementById('hinted')!, { label: 'Counts', data }, { features: [A.tooltip()] });
  const dup = A.line(document.getElementById('untitled')!, { label: 'Dup', data }, { features: [A.tooltip()] });
  dup.update({ label: 'Dup', data, xDomain: [5, 1] });
  w.__diagnostics = [...clean.diagnostics(), ...dup.diagnostics()];
}
