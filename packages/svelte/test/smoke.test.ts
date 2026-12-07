import { expect, test } from "vitest";

test("imports in Node with zero top-level DOM access", async () => {
  expect(globalThis.document).toBeUndefined();
  const mod = await import("@axylo/svelte");
  expect(typeof mod).toBe("object");
});
