import { describe, expect, it } from "vitest";
import { FakeDocument } from "./fake-dom";

describe("FakeElement id", () => {
  it("is reflected to the id attribute in both directions", () => {
    const el = new FakeDocument().createElement("div");
    expect(el.id).toBe("");
    el.id = "x";
    expect(el.getAttribute("id")).toBe("x");
    el.setAttribute("id", "y");
    expect(el.id).toBe("y");
  });
});
