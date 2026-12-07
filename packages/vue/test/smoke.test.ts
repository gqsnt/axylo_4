import { expect, test, vi } from "vitest";

vi.mock("vue", () => ({
  defineComponent: (options: object) => options,
}));

test("imports in Node with zero top-level DOM access", async () => {
  expect(globalThis.document).toBeUndefined();
  const mod = await import("@axylo/vue");
  expect(mod.AxyloChart).toBeDefined();
  expect(mod.useAxyloChart).toBeTypeOf("function");
  expect(mod.createVueChart).toBeTypeOf("function");
  expect(mod.AxyloLine).toBeDefined();
  expect(mod.AxyloBar).toBeDefined();
  expect(mod.AxyloScatter).toBeDefined();
  expect(mod.AxyloDonut).toBeDefined();
});
