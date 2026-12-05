import { describe, expect, it } from "vitest";
import sizeCaps from "../../scripts/size-caps.json" with { type: "json" };
// @ts-expect-error scripts/size.mjs is plain JavaScript without declarations
import * as size from "../../scripts/size.mjs";

const { assertFresh, exceeds, SIZE_TARGETS } = size as {
  assertFresh: (receipt: unknown, head: string) => void;
  exceeds: (totalBytes: number, targetKiB: number | null) => boolean;
  SIZE_TARGETS: Record<string, number>;
};

describe("size target comparison", () => {
  it.each([
    [40 * 1024, 40, false],
    [40 * 1024 + 1, 40, true], // Rounds to 40.00 KiB in the table.
    [0, 0, false],
    [1, 0, true],
    [10 ** 9, null, false],
  ])("%i bytes against %s KiB: over = %s", (bytes, target, over) => {
    expect(exceeds(bytes, target)).toBe(over);
  });

  it("exposes the registry caps in KiB under the acceptance checker's row names", () => {
    expect(SIZE_TARGETS["line only (export { line } from 'axylo')"]).toBe(
      sizeCaps.gzip9Bytes["root:line"] / 1024,
    );
    expect(SIZE_TARGETS["bare import (import 'axylo')"]).toBe(sizeCaps.gzip9Bytes["bare:axylo"]);
    expect(SIZE_TARGETS["base stylesheet (axylo/base.css)"]).toBe(
      sizeCaps.gzip9Bytes["axylo/base.css"] / 1024,
    );
  });
});

describe("size receipt freshness", () => {
  const head = "current-head";
  const receipt = { commit: head, dirty: false, measuredAt: "2026-12-04T00:00:00.000Z" };

  it("accepts a clean receipt for HEAD", () => {
    expect(() => assertFresh(receipt, head)).not.toThrow();
  });

  it("rejects a receipt for a different commit", () => {
    expect(() => assertFresh({ ...receipt, commit: "old-head" }, head)).toThrow(
      "does not match HEAD",
    );
  });

  it.each([true, null, undefined])("rejects dirty status %s", (dirty) => {
    expect(() => assertFresh({ ...receipt, dirty }, head)).toThrow("dirty or unknown tree");
  });

  it("rejects legacy receipts without top-level provenance", () => {
    expect(() => assertFresh({ packed: receipt }, head)).toThrow("commit (missing)");
  });

  it("rejects a malformed measurement timestamp", () => {
    expect(() => assertFresh({ ...receipt, measuredAt: "invalid" }, head)).toThrow(
      "no valid measuredAt",
    );
  });
});
