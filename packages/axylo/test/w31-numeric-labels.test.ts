// Round 20 DX/SRE: every category, row and ring label goes through fitTick. A year or an id that arrived
// as a JSON number has no .slice, and the DOM would have printed it, so the fit prints it too.
import { describe, expect, it } from "vitest";
import { fitTick } from "../src/charts/cartesian-core.js";

const asLabel = (value: number): string => value as unknown as string;

describe("fitTick: a label given as a number", () => {
  it("is returned as its decimal text when it fits", () => {
    expect(fitTick(asLabel(2021), 100)).toBe("2021");
    expect(fitTick(asLabel(0), 100)).toBe("0");
  });

  it("is cut around an ellipsis at seven pixels a character like any other label", () => {
    // 28 px hold four characters: two leading, the ellipsis, one trailing.
    expect(fitTick(asLabel(123456789), 28)).toBe("12…9");
    expect(fitTick("123456789", 28)).toBe("12…9");
  });
});
