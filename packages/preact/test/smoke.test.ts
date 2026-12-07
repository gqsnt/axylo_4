import { expect, test, vi } from "vitest";

vi.mock("preact", () => ({ h: vi.fn() }));
vi.mock("preact/hooks", () => ({ useEffect: vi.fn(), useRef: vi.fn() }));

test("imports in Node with zero top-level DOM access", async () => {
  expect(globalThis.document).toBeUndefined();
  const mod = await import("@axylo/preact");
  expect(typeof mod).toBe("object");
});
