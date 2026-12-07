import { expect, test, vi } from "vitest";

vi.mock("solid-js", () => ({
  createEffect: vi.fn(),
  onCleanup: vi.fn(),
}));

test("imports in Node with zero top-level DOM access", async () => {
  expect(globalThis.document).toBeUndefined();
  const mod = await import("@axylo/solid");
  expect(typeof mod.createAxyloChart).toBe("function");
  expect(typeof mod.AxyloChart).toBe("function");
});
