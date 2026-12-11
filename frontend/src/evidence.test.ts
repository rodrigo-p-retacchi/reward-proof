import { describe, expect, it } from "vitest";
import { evidenceJson, fingerprint, makeEvidence } from "./evidence.js";

describe("fingerprint", () => {
  it("does not depend on key order", async () => {
    expect(await fingerprint({ a: 1, b: { c: 2n, d: "x" } })).toBe(await fingerprint({ b: { d: "x", c: 2n }, a: 1 }));
  });

  it("changes when a fact changes", async () => {
    expect(await fingerprint({ amount: 1n })).not.toBe(await fingerprint({ amount: 2n }));
  });

  it("matches a known SHA-256", async () => {
    expect(await fingerprint({})).toBe("44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
  });
});

describe("makeEvidence", () => {
  it("embeds the schema in the facts and the fingerprint", async () => {
    const evidence = await makeEvidence("reward-proof.test.v1", { amount: 5n });
    expect(evidence.fingerprint).toBe(await fingerprint({ schema: "reward-proof.test.v1", amount: 5n }));
    expect(JSON.parse(evidenceJson(evidence)).facts).toEqual({ amount: "5", schema: "reward-proof.test.v1" });
  });
});
