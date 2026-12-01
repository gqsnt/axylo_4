// Runs on the page clock, with no layout reads, readbacks or screenshots.
// Both endpoints are frame opportunities. Neither implies compositor presentation.
export const frame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
export async function timeMount(construct, handles) {
  const start = performance.now();
  construct();
  const syncMountMs = performance.now() - start;
  const first = Promise.all(handles.map((h) => h.signal.first)).then(async (witnessed) =>
    witnessed.every(Boolean) ? (await frame()) - start : null,
  );
  await Promise.all(handles.flatMap((h) => [h.signal.done, h.ready]));
  let end = await frame(),
    quiet = 0;
  let previous = handles.map((h) => h.signal.revision);
  while (quiet < 2) {
    const t = await frame(),
      next = handles.map((h) => h.signal.revision);
    if (next.some((v, i) => v !== previous[i])) {
      end = t;
      quiet = 0;
    } else quiet++;
    previous = next;
  }
  return { syncMountMs, wallFirstVisibleMs: await first, wallSettledMs: end - start };
}
