import { writeFileSync } from "node:fs";

import { buildTree, type Leaf } from "../src/merkle.js";

let state = 0x2545f491n;
function next(): bigint {
  state = (state * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
  return state >> 11n;
}
function below(max: number): number {
  return Number(next() % BigInt(max));
}
function hex(bytes: number): string {
  return Array.from({ length: bytes }, () => below(256).toString(16).padStart(2, "0")).join("");
}
function amount(): bigint {
  const pick = below(5);
  if (pick === 0) return 0n;
  if (pick === 1) return 1n << BigInt(below(128));
  if (pick === 2) return (1n << 128n) - 1n;
  if (pick === 3) return next() * next();
  return BigInt(below(10_000_000_000));
}

const sizes = [1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33, 50, 64, 65];
const bytes = (value: string) => `#"${value}"`;
const lines: string[] = [
  "use reward_proof/merkle",
  "",
  "fn proves(index: Int, pkh: ByteArray, skh: ByteArray, amount: Int, proof: List<ByteArray>, root: ByteArray) -> Bool {",
  "  merkle.root_from_proof(merkle.leaf_hash(index, pkh, skh, amount), index, proof) == root",
  "}",
  "",
];

sizes.forEach((size, caseNumber) => {
  const leaves: Leaf[] = Array.from({ length: size }, (_, index) => ({
    index,
    pkh: hex(28),
    skh: below(2) === 0 ? "00".repeat(28) : hex(28),
    amount: amount(),
  }));
  const tree = buildTree(leaves);
  const picks = [...new Set([0, size - 1, below(size), below(size)])];
  const checks: string[] = [];
  const attacks: string[] = [];
  for (const i of picks) {
    const leaf = leaves[i]!;
    const proof = `[${tree.proofFor(i).map(bytes).join(", ")}]`;
    const args = `${i}, ${bytes(leaf.pkh)}, ${bytes(leaf.skh)}`;
    const more = leaf.amount === (1n << 128n) - 1n ? leaf.amount - 1n : leaf.amount + 1n;
    checks.push(`proves(${args}, ${leaf.amount}, ${proof}, ${bytes(tree.root)})`);
    attacks.push(`!proves(${args}, ${more}, ${proof}, ${bytes(tree.root)})`);
  }
  lines.push(`test parity_tree_of_${size}_leaves_${caseNumber}() {`, "  and {", ...checks.map((c) => `    ${c},`), ...attacks.map((c) => `    ${c},`), "  }", "}", "");
});

writeFileSync(new URL("../../on-chain/lib/reward_proof/merkle_parity.test.ak", import.meta.url), lines.join("\n"));
console.log(`wrote ${sizes.length} parity tests`);
