import { describe, expect, it } from "vitest";
import { buildTree, leafHash, nodeHash, verifyProof, type Leaf } from "./merkle.js";

const ZERO_SKH = "00".repeat(28);
const pkhs = ["10".repeat(28), "11".repeat(27) + "12", "12".repeat(28), "13".repeat(28), "14".repeat(28)];
const leaves: Leaf[] = pkhs.map((pkh, index) => ({
  index,
  pkh,
  skh: index === 3 ? "57".repeat(28) : ZERO_SKH,
  amount: 10_000_000n,
}));

const ROOT = "9b28094f3fe19f2449d75141b279eaf9e7f407bab8dfb482bab2334888a5bc35";
const PROOF_3 = [
  "c1c8f91085d9e17aaa6574bd099a1a4503fb9e9cfd268d617bb71c26706b961f",
  "c39bdd0316bb417ca015b4c6952bdac631c46b9523eac52ec61ea4a3cfb58bcf",
  "17bf9a540a15d631c6f784b7b4d291efb26f90f1b93cd680bc0658bc30489d01",
];

describe("leafHash", () => {
  it("matches the vector for leaf 0", () => {
    expect(leafHash(leaves[0]!)).toBe("3a7d5200fe29d595e0a807c80f4ab0c372260e0d6493102bf850f31fd53233d6");
  });

  it("matches the vector for leaf 3", () => {
    expect(leafHash(leaves[3]!)).toBe("e80cee69e033e3d9d260d412577a2e3a814dcb84a88851af9307d856a89e9c23");
  });

  it("rejects malformed key hashes and amounts", () => {
    expect(() => leafHash({ ...leaves[0]!, pkh: "10" })).toThrow();
    expect(() => leafHash({ ...leaves[0]!, skh: "zz".repeat(28) })).toThrow();
    expect(() => leafHash({ ...leaves[0]!, amount: -1n })).toThrow();
    expect(() => leafHash({ ...leaves[0]!, amount: 1n << 128n })).toThrow();
    expect(() => leafHash({ ...leaves[0]!, index: -1 })).toThrow();
  });
});

describe("buildTree", () => {
  const tree = buildTree(leaves);

  it("reproduces the published root", () => {
    expect(tree.root).toBe(ROOT);
  });

  it("reproduces the proof of leaf 3", () => {
    expect(tree.proofFor(3)).toEqual(PROOF_3);
  });

  it("produces proofs that verify for every leaf", () => {
    for (const leaf of leaves) {
      expect(verifyProof(leaf, tree.proofFor(leaf.index), ROOT)).toBe(true);
    }
  });

  it("pads with zero hashes up to the next power of two", () => {
    const zero = "00".repeat(32);
    const l = leaves.map(leafHash);
    const left = nodeHash(nodeHash(l[0]!, l[1]!), nodeHash(l[2]!, l[3]!));
    const right = nodeHash(nodeHash(l[4]!, zero), nodeHash(zero, zero));
    expect(nodeHash(left, right)).toBe(ROOT);
  });

  it("uses the leaf hash as the root of a single leaf tree", () => {
    const single = buildTree([leaves[0]!]);
    expect(single.root).toBe(leafHash(leaves[0]!));
    expect(single.proofFor(0)).toEqual([]);
    expect(verifyProof(leaves[0]!, [], single.root)).toBe(true);
  });

  it("rejects indexes outside 0..n-1", () => {
    expect(() => tree.proofFor(-1)).toThrow();
    expect(() => tree.proofFor(5)).toThrow();
    expect(() => tree.proofFor(1.5)).toThrow();
  });

  it("rejects leaves whose indexes are not 0..n-1 in order", () => {
    expect(() => buildTree([])).toThrow();
    expect(() => buildTree([leaves[1]!, leaves[0]!])).toThrow();
    expect(() => buildTree([{ ...leaves[0]!, index: 1 }])).toThrow();
  });
});

describe("verifyProof", () => {
  it("rejects a changed amount", () => {
    expect(verifyProof({ ...leaves[3]!, amount: 10_000_001n }, PROOF_3, ROOT)).toBe(false);
  });

  it("rejects a changed stake key", () => {
    expect(verifyProof({ ...leaves[3]!, skh: ZERO_SKH }, PROOF_3, ROOT)).toBe(false);
  });

  it("rejects a proof used with another index", () => {
    expect(verifyProof({ ...leaves[3]!, index: 2 }, PROOF_3, ROOT)).toBe(false);
  });

  it("rejects a tampered or truncated proof", () => {
    expect(verifyProof(leaves[3]!, [PROOF_3[0]!, PROOF_3[2]!, PROOF_3[1]!], ROOT)).toBe(false);
    expect(verifyProof(leaves[3]!, PROOF_3.slice(0, 2), ROOT)).toBe(false);
    expect(verifyProof(leaves[3]!, [...PROOF_3.slice(0, 2), "xyz"], ROOT)).toBe(false);
  });

  it("rejects another root", () => {
    expect(verifyProof(leaves[3]!, PROOF_3, "00".repeat(32))).toBe(false);
  });
});
