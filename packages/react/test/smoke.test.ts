import { expect, test, vi } from "vitest";

vi.mock("react", () => ({
  forwardRef: (render: unknown) => ({ render }),
}));

test("imports in Node with zero top-level DOM access", async () => {
  expect(globalThis.document).toBeUndefined();
  const mod = await import("@axylo/react");
  expect(mod).toMatchObject({
    AxyloChart: { render: expect.any(Function) },
    useAxyloChart: expect.any(Function),
    createReactChart: expect.any(Function),
    AxyloLine: { render: expect.any(Function) },
    AxyloBar: { render: expect.any(Function) },
    AxyloScatter: { render: expect.any(Function) },
    AxyloDonut: { render: expect.any(Function) },
  });
});
