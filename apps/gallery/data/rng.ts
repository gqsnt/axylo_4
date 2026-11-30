// Seeded PRNG and a fixed UTC virtual clock: every dataset is a pure function of its seed, so screenshots,
// oracles and readings are identical across runs; nothing here reads wall time or an unseeded source.

/** mulberry32: small, fast, and good enough for synthetic dashboards. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal by Box-Muller from a seeded source. */
export function gaussian(next: () => number): () => number {
  return () => {
    const u = Math.max(next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
}

/** The gallery's "now": 2026-06-01T00:00:00Z. */
export const EPOCH_MS = Date.UTC(2026, 5, 1);
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** ISO date (YYYY-MM-DD) of `days` after the epoch, in UTC. */
export function isoDay(days: number): string {
  return new Date(EPOCH_MS + days * DAY_MS).toISOString().slice(0, 10);
}

export const round = (v: number, digits = 1): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
