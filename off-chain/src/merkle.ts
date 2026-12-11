import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

export type Leaf = { index: number; pkh: string; skh: string; amount: bigint };

export type MerkleTree = { root: string; proofFor(index: number): string[] };

const HASH_BYTES = 32;
const KEY_HASH_HEX = 56;
const MAX_U64 = (1n << 64n) - 1n;
const MAX_U128 = (1n << 128n) - 1n;
const HEX = /^[0-9a-fA-F]*$/;

function blake2b256(data: Uint8Array): Uint8Array {
  return blake2b(data, { dkLen: HASH_BYTES });
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function uintBE(value: bigint, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  let v = value;
  for (let i = bytes - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function hexOfLength(value: string, length: number, name: string): Uint8Array {
  if (typeof value !== "string" || value.length !== length || !HEX.test(value)) {
    throw new Error(`${name} must be ${length} hex characters`);
  }
  return hexToBytes(value);
}

function checkIndex(index: number, max: bigint): void {
  if (!Number.isSafeInteger(index) || index < 0 || BigInt(index) > max) {
    throw new Error(`invalid index ${index}`);
  }
}

function leafBytes(leaf: Leaf): Uint8Array {
  checkIndex(leaf.index, MAX_U64);
  if (typeof leaf.amount !== "bigint" || leaf.amount < 0n || leaf.amount > MAX_U128) {
    throw new Error("amount must be a bigint between 0 and 2^128 - 1");
  }
  return blake2b256(
    concat(
      Uint8Array.of(0x00),
      uintBE(BigInt(leaf.index), 8),
      hexOfLength(leaf.pkh, KEY_HASH_HEX, "pkh"),
      hexOfLength(leaf.skh, KEY_HASH_HEX, "skh"),
      uintBE(leaf.amount, 16),
    ),
  );
}

function nodeBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  return blake2b256(concat(Uint8Array.of(0x01), left, right));
}

export function leafHash(leaf: Leaf): string {
  return bytesToHex(leafBytes(leaf));
}

export function nodeHash(left: string, right: string): string {
  return bytesToHex(
    nodeBytes(hexOfLength(left, HASH_BYTES * 2, "left"), hexOfLength(right, HASH_BYTES * 2, "right")),
  );
}

export function buildTree(leaves: Leaf[]): MerkleTree {
  if (leaves.length === 0) {
    throw new Error("a tree needs at least one leaf");
  }
  leaves.forEach((leaf, position) => {
    if (leaf.index !== position) {
      throw new Error(`leaf at position ${position} has index ${leaf.index}, expected ${position}`);
    }
  });

  let width = 1;
  while (width < leaves.length) width *= 2;

  const levels: Uint8Array[][] = [];
  let level = Array.from({ length: width }, (_, i) =>
    i < leaves.length ? leafBytes(leaves[i]!) : new Uint8Array(HASH_BYTES),
  );
  levels.push(level);
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(nodeBytes(level[i]!, level[i + 1]!));
    }
    levels.push(next);
    level = next;
  }

  const root = bytesToHex(level[0]!);
  const count = leaves.length;

  return {
    root,
    proofFor(index: number): string[] {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new Error(`index ${index} is not in 0..${count - 1}`);
      }
      const proof: string[] = [];
      let position = index;
      for (let depth = 0; depth < levels.length - 1; depth++) {
        proof.push(bytesToHex(levels[depth]![position ^ 1]!));
        position >>= 1;
      }
      return proof;
    },
  };
}

export function verifyProof(leaf: Leaf, proof: string[], root: string): boolean {
  try {
    const expected = hexOfLength(root, HASH_BYTES * 2, "root");
    if (proof.length > 53 || leaf.index >= 2 ** proof.length) return false;
    let current = leafBytes(leaf);
    let position = leaf.index;
    for (const sibling of proof) {
      const s = hexOfLength(sibling, HASH_BYTES * 2, "proof");
      current = position % 2 === 0 ? nodeBytes(current, s) : nodeBytes(s, current);
      position = Math.floor(position / 2);
    }
    return bytesToHex(current) === bytesToHex(expected);
  } catch {
    return false;
  }
}
