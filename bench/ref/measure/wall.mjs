// Runs on the page clock, with no layout reads, readbacks or screenshots.
// Both endpoints are frame opportunities. Neither implies compositor presentation.
export const frame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
export async function timeMount(construct, handles, tag) {
  const start = performance.now();
  construct();
  const syncMountMs = performance.now() - start;
  const first = Promise.all(handles.map((h) => h.signal.first)).then(async (witnessed) => {
    if (!witnessed.every(Boolean)) return null;
    const time = await frame();
    if (tag) performance.mark(tag + ":first-data");
    return time - start;
  });
  await Promise.all(handles.flatMap((h) => [h.signal.done, h.ready]));
  let end = await frame(),
    quiet = 0;
  if (tag) performance.mark(tag + ":settled-frame");
  let previous = handles.map((h) => h.signal.revision);
  while (quiet < 2) {
    const t = await frame(),
      next = handles.map((h) => h.signal.revision);
    if (next.some((v, i) => v !== previous[i])) {
      end = t;
      if (tag) performance.mark(tag + ":settled-frame");
      quiet = 0;
    } else quiet++;
    previous = next;
  }
  return { syncMountMs, wallFirstVisibleMs: await first, wallSettledMs: end - start };
}
