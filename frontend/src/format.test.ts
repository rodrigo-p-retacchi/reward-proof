import { describe, expect, it } from "vitest";
import { formatAda, formatShare } from "./format.js";

describe("formatAda", () => {
  it("rounds to two decimals instead of truncating", () => {
    expect(formatAda(99_999_999n)).toBe("100.00");
    expect(formatAda(66_666_666n)).toBe("66.67");
    expect(formatAda(33_333_333n)).toBe("33.33");
    expect(formatAda(0n)).toBe("0.00");
    expect(formatAda(1_234_567_890n)).toBe("1,234.57");
  });
});

describe("formatShare", () => {
  it("returns a percentage with one decimal", () => {
    expect(formatShare(1n, 3n)).toBe("33.3%");
    expect(formatShare(0n, 0n)).toBe("0%");
  });
});
