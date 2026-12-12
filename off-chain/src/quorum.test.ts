import { describe, expect, it } from "vitest";

import { checkTerms, quorumParts, quorumScript, type QuorumApproval } from "./quorum.js";

const a = "aa".repeat(28);
const b = "bb".repeat(28);
const c = "cc".repeat(28);

describe("quorumScript", () => {
  it("derives a script hash and a script reward address from the terms", () => {
    const quorum = quorumScript({ signers: [a, b, c], threshold: 2 }, "preprod");
    expect(quorum.scriptHash).toMatch(/^[0-9a-f]{56}$/);
    expect(quorum.credential).toEqual({ kind: "script", hash: quorum.scriptHash });
    expect(quorum.rewardAddress.startsWith("stake_test1")).toBe(true);
  });

  it("gives another hash when the threshold or the signers change", () => {
    const base = quorumScript({ signers: [a, b, c], threshold: 2 }, "preprod").scriptHash;
    expect(quorumScript({ signers: [a, b, c], threshold: 3 }, "preprod").scriptHash).not.toBe(base);
    expect(quorumScript({ signers: [a, b], threshold: 2 }, "preprod").scriptHash).not.toBe(base);
  });
});

describe("checkTerms", () => {
  it("rejects malformed terms", () => {
    expect(() => checkTerms({ signers: [a, a], threshold: 1 })).toThrow("distinct");
    expect(() => checkTerms({ signers: [a, "ab"], threshold: 1 })).toThrow("28-byte");
    expect(() => checkTerms({ signers: [a, b], threshold: 0 })).toThrow("threshold");
    expect(() => checkTerms({ signers: [a, b], threshold: 3 })).toThrow("threshold");
    expect(() => checkTerms({ signers: [], threshold: 1 })).toThrow("threshold");
  });
});

describe("quorumParts", () => {
  const quorum = quorumScript({ signers: [a, b, c], threshold: 2 }, "preprod");
  const operator = quorum.credential;
  const approval = (approvers: string[]): QuorumApproval => ({ quorum, approvers });

  it("builds the withdrawal and one required signer per approver", () => {
    const parts = quorumParts(operator, approval([a, c])) as unknown as Record<string, any>[];
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatchObject({ kind: "withdrawal", witness: { type: "plutus", script: { scriptHash: quorum.scriptHash } } });
    expect(BigInt(parts[0]!.amount)).toBe(0n);
    expect(parts.slice(1).map((part) => [part.kind, part.credential.type, part.credential.value])).toEqual([
      ["guard", "KEY", a],
      ["guard", "KEY", c],
    ]);
  });

  it("refuses too few approvers", () => {
    expect(() => quorumParts(operator, approval([a]))).toThrow("needs 2 approvals");
  });

  it("refuses an approver that is not a signer, and repeated approvers", () => {
    expect(() => quorumParts(operator, approval([a, "dd".repeat(28)]))).toThrow("quorum signers");
    expect(() => quorumParts(operator, approval([a, a]))).toThrow("distinct");
  });

  it("refuses a quorum that is not the operator of the campaign", () => {
    expect(() => quorumParts({ kind: "key", hash: a }, approval([a, b]))).toThrow("not the operator");
    expect(() => quorumParts({ kind: "script", hash: "ee".repeat(28) }, approval([a, b]))).toThrow("not the operator");
  });
});
