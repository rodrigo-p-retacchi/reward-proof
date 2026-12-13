import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { countInSource, countTests } from "./test-count.js";

describe("build-time test count", () => {
  it("counts Aiken tests and TypeScript cases", () => {
    expect(countInSource("test a() { True }\n  test b_2(x via fuzz.int()) { True }\nfn test_c() {}", "aiken")).toBe(2);
    expect(countInSource(`it("a", () => {}); test('b', () => {}); it.each([1, 2])("c %i", () => {}); its("x")`, "ts")).toBe(3);
  });

  it("finds the repository's real suites", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    expect(countTests(root)).toBeGreaterThan(300);
  });
});
