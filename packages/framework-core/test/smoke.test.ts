import { expect, test } from "vitest";

test("imports in Node with no runtime exports", async () => {
  expect(globalThis.document).toBeUndefined();
  expect(Object.keys(await import("@axylo/framework-core"))).toEqual([]);
});
