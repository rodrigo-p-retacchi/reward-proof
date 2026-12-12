import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { attribute, type Holder, type LpEvent } from "./attribution.js";
import { buildTree, verifyProof, type Leaf } from "./merkle.js";
import { checkTerms, quorumParts, quorumScript } from "./quorum.js";

const MAX_U128 = (1n << 128n) - 1n;
const hash28 = fc.uint8Array({ minLength: 28, maxLength: 28 }).map((bytes) => Buffer.from(bytes).toString("hex"));
const amount = fc.oneof(
  fc.bigInt({ min: 0n, max: 1_000_000n }),
  fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
  fc.constantFrom(0n, 1n, (1n << 63n) - 1n, 1n << 63n, (1n << 64n) - 1n, 1n << 64n, MAX_U128 - 1n, MAX_U128),
  fc.bigInt({ min: 0n, max: MAX_U128 }),
);
const leaves = (max: number) =>
  fc
    .array(fc.record({ pkh: hash28, skh: hash28, amount }), { minLength: 1, maxLength: max })
    .map((items) => items.map((item, index): Leaf => ({ index, ...item })));

const flip = (hex: string, at: number): string => {
  const i = at % hex.length;
  const digit = (parseInt(hex[i]!, 16) ^ 1).toString(16);
  return hex.slice(0, i) + digit + hex.slice(i + 1);
};

describe("merkle: every proof of every tree", () => {
  it("verifies for any tree size and any amount, up to 2^128 - 1", () => {
    fc.assert(
      fc.property(leaves(70), (items) => {
        const tree = buildTree(items);
        return items.every((leaf) => verifyProof(leaf, tree.proofFor(leaf.index), tree.root));
      }),
      { numRuns: 120 },
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(leaves(40), (items) => buildTree(items).root === buildTree(items.map((l) => ({ ...l }))).root),
      { numRuns: 60 },
    );
  });

  it("rejects a leaf with a changed amount, payee, stake key or index", () => {
    fc.assert(
      fc.property(leaves(40), fc.nat(), fc.nat(), (items, pick, bit) => {
        const tree = buildTree(items);
        const leaf = items[pick % items.length]!;
        const proof = tree.proofFor(leaf.index);
        const otherAmount = leaf.amount === MAX_U128 ? leaf.amount - 1n : leaf.amount + 1n;
        const mutations: Leaf[] = [
          { ...leaf, amount: otherAmount },
          { ...leaf, pkh: flip(leaf.pkh, bit) },
          { ...leaf, skh: flip(leaf.skh, bit) },
          { ...leaf, index: leaf.index + 1 },
          { ...leaf, index: leaf.index + 2 ** proof.length },
        ];
        return mutations.every((mutated) => !verifyProof(mutated, proof, tree.root));
      }),
      { numRuns: 150 },
    );
  });

  it("rejects the proof of another leaf", () => {
    fc.assert(
      fc.property(leaves(40).filter((items) => items.length > 1), fc.nat(), fc.nat(), (items, a, b) => {
        const tree = buildTree(items);
        const i = a % items.length;
        const j = (i + 1 + (b % (items.length - 1))) % items.length;
        const same = JSON.stringify(tree.proofFor(i)) === JSON.stringify(tree.proofFor(j));
        return same || !verifyProof(items[i]!, tree.proofFor(j), tree.root);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects a proof with a flipped bit, a missing step or an extra step", () => {
    fc.assert(
      fc.property(leaves(40), fc.nat(), fc.nat(), fc.nat(), (items, pick, step, bit) => {
        const tree = buildTree(items);
        const leaf = items[pick % items.length]!;
        const proof = tree.proofFor(leaf.index);
        if (proof.length === 0) return !verifyProof(leaf, ["00".repeat(32)], tree.root);
        const flipped = proof.map((s, k) => (k === step % proof.length ? flip(s, bit) : s));
        return (
          !verifyProof(leaf, flipped, tree.root) &&
          !verifyProof(leaf, proof.slice(1), tree.root) &&
          !verifyProof(leaf, proof.slice(0, -1), tree.root) &&
          !verifyProof(leaf, [...proof, "00".repeat(32)], tree.root)
        );
      }),
      { numRuns: 150 },
    );
  });

  it("rejects a proof against a root with a flipped bit", () => {
    fc.assert(
      fc.property(leaves(30), fc.nat(), fc.nat(), (items, pick, bit) => {
        const tree = buildTree(items);
        const leaf = items[pick % items.length]!;
        return !verifyProof(leaf, tree.proofFor(leaf.index), flip(tree.root, bit));
      }),
      { numRuns: 100 },
    );
  });

  it("changes the root when any single leaf changes", () => {
    fc.assert(
      fc.property(leaves(40), fc.nat(), (items, pick) => {
        const i = pick % items.length;
        const bumped = items.map((l) => (l.index === i ? { ...l, amount: l.amount === MAX_U128 ? 0n : l.amount + 1n } : l));
        return buildTree(items).root !== buildTree(bumped).root;
      }),
      { numRuns: 100 },
    );
  });

  it("rejects well-formed but random proofs for a real leaf", () => {
    const hash32 = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((bytes) => Buffer.from(bytes).toString("hex"));
    fc.assert(
      fc.property(leaves(40), fc.nat(), fc.array(hash32, { minLength: 0, maxLength: 8 }), fc.integer({ min: 0, max: 300 }), (items, pick, proof, index) => {
        const tree = buildTree(items);
        const leaf = { ...items[pick % items.length]!, index };
        const real = index < items.length ? tree.proofFor(index) : [];
        fc.pre(JSON.stringify(proof) !== JSON.stringify(real));
        return !verifyProof(leaf, proof, tree.root);
      }),
      { numRuns: 300 },
    );
  });

  it("never throws on hostile input to verifyProof, it only answers false", () => {
    fc.assert(
      fc.property(
        fc.record({ index: fc.integer(), pkh: fc.string(), skh: fc.string(), amount: fc.bigInt({ min: -(1n << 200n), max: 1n << 200n }) }),
        fc.array(fc.string(), { maxLength: 70 }),
        fc.string(),
        (leaf, proof, root) => verifyProof(leaf, proof, root) === false,
      ),
      { numRuns: 300 },
    );
  });
});

const holder = fc.record({ pkh: hash28, skh: hash28, qty: fc.bigInt({ min: 0n, max: 1n << 70n }) });
const pool = fc.array(fc.record({ pkh: hash28, skh: hash28 }), { minLength: 1, maxLength: 8 });
const events = (max: number) =>
  pool.chain((owners) =>
    fc.array(
      fc.record({
        txHash: fc.uint8Array({ minLength: 32, maxLength: 32 }).map((bytes) => Buffer.from(bytes).toString("hex")),
        slot: fc.integer({ min: 0, max: 1000 }),
        mints: fc.array(fc.record({ who: fc.constantFrom(...owners), qty: fc.bigInt({ min: 0n, max: 1n << 70n }) }), { maxLength: 4 }),
        burns: fc.array(fc.record({ who: fc.constantFrom(...owners), qty: fc.bigInt({ min: 0n, max: 1n << 70n }) }), { maxLength: 4 }),
        transfersOut: fc.array(fc.record({ who: fc.constantFrom(...owners), qty: fc.bigInt({ min: 0n, max: 1n << 70n }) }), { maxLength: 4 }),
      }),
      { maxLength: max },
    ).map((list): LpEvent[] =>
      list.map((e) => ({
        txHash: e.txHash,
        slot: e.slot,
        mints: e.mints.map((m): Holder => ({ ...m.who, qty: m.qty })),
        burns: e.burns.map((m): Holder => ({ ...m.who, qty: m.qty })),
        transfersOut: e.transfersOut.map((m): Holder => ({ ...m.who, qty: m.qty })),
      })),
    ),
  );
const budget = fc.oneof(
  fc.bigInt({ min: 0n, max: 10_000_000_000n }),
  fc.constantFrom(0n, 1n, 2n, (1n << 63n) - 1n, (1n << 64n) - 1n, 1n << 100n, MAX_U128),
  fc.bigInt({ min: 0n, max: MAX_U128 }),
);
const window = { fromSlot: 0, toSlot: 1000 };

describe("attribution: the split of any history", () => {
  it("never pays out more than the budget and loses less than one unit per holder in rounding", () => {
    fc.assert(
      fc.property(events(30), budget, (history, total) => {
        const result = attribute(history, { budget: total, ...window });
        const paid = result.reduce((sum, leaf) => sum + leaf.amount, 0n);
        const eligible = new Set<string>();
        const net = new Map<string, bigint>();
        for (const e of history) {
          for (const m of e.mints) net.set(`${m.pkh}:${m.skh}`, (net.get(`${m.pkh}:${m.skh}`) ?? 0n) + m.qty);
          for (const b of e.burns) net.set(`${b.pkh}:${b.skh}`, (net.get(`${b.pkh}:${b.skh}`) ?? 0n) - b.qty);
          for (const t of e.transfersOut ?? []) net.set(`${t.pkh}:${t.skh}`, (net.get(`${t.pkh}:${t.skh}`) ?? 0n) - t.qty);
        }
        for (const [key, value] of net) if (value > 0n) eligible.add(key);
        return paid <= total && (result.length === 0 || total - paid < BigInt(eligible.size));
      }),
      { numRuns: 300 },
    );
  });

  it("gives positive amounts, dense sorted indexes and fits the Merkle leaf", () => {
    fc.assert(
      fc.property(events(30), budget, (history, total) => {
        const result = attribute(history, { budget: total, ...window });
        const sorted = result.every((l, i) => l.index === i && l.amount > 0n && l.amount <= MAX_U128);
        const keys = result.map((l) => `${l.pkh}:${l.skh}`);
        const unique = new Set(keys).size === keys.length;
        if (result.length > 0) buildTree(result);
        return sorted && unique;
      }),
      { numRuns: 200 },
    );
  });

  it("gives the same split for any order of the events", () => {
    fc.assert(
      fc.property(events(30), budget, fc.integer(), (history, total, seed) => {
        const shuffled = [...history].sort((a, b) => ((a.slot * 31 + seed) % 7) - ((b.slot * 31 + seed) % 7) || a.txHash.localeCompare(b.txHash));
        const one = attribute(history, { budget: total, ...window });
        const two = attribute(shuffled, { budget: total, ...window });
        return JSON.stringify(one, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ===
          JSON.stringify(two, (_, v) => (typeof v === "bigint" ? v.toString() : v));
      }),
      { numRuns: 150 },
    );
  });

  it("ignores events outside the slot window", () => {
    fc.assert(
      fc.property(events(30), budget, (history, total) => {
        const outside = history.map((e) => ({ ...e, slot: e.slot + 5000 }));
        const both = attribute([...history, ...outside], { budget: total, ...window });
        const inside = attribute(history, { budget: total, ...window });
        const text = (leaves: unknown) => JSON.stringify(leaves, (_, v) => (typeof v === "bigint" ? v.toString() : v));
        return text(both) === text(inside);
      }),
      { numRuns: 100 },
    );
  });

  it("pays nobody when everything was burned or nothing was minted", () => {
    fc.assert(
      fc.property(pool, budget, fc.bigInt({ min: 1n, max: 1n << 70n }), (owners, total, qty) => {
        const mint: LpEvent = { txHash: "aa".repeat(32), slot: 1, mints: owners.map((o) => ({ ...o, qty })), burns: [] };
        const burn: LpEvent = { txHash: "bb".repeat(32), slot: 2, mints: [], burns: owners.map((o) => ({ ...o, qty })) };
        return attribute([mint, burn], { budget: total, ...window }).length === 0 && attribute([], { budget: total, ...window }).length === 0;
      }),
      { numRuns: 100 },
    );
  });

  it("splits in proportion to the holdings", () => {
    fc.assert(
      fc.property(hash28, hash28, hash28, hash28, fc.bigInt({ min: 1n, max: 1n << 60n }), fc.bigInt({ min: 1n, max: 1n << 60n }), budget, (p1, s1, p2, s2, q1, q2, total) => {
        fc.pre(p1 !== p2);
        const history: LpEvent[] = [{ txHash: "cc".repeat(32), slot: 1, mints: [{ pkh: p1, skh: s1, qty: q1 }, { pkh: p2, skh: s2, qty: q2 }], burns: [] }];
        const out = attribute(history, { budget: total, ...window });
        const find = (p: string) => out.find((l) => l.pkh === p)?.amount ?? 0n;
        const exact1 = (total * q1) / (q1 + q2);
        const exact2 = (total * q2) / (q1 + q2);
        return find(p1) === exact1 && find(p2) === exact2;
      }),
      { numRuns: 150 },
    );
  });

  it("gives zero credit to arbitrary mint-transfer-burn attack cycles", () => {
    fc.assert(
      fc.property(
        events(20),
        hash28,
        hash28,
        hash28,
        hash28,
        fc.array(fc.bigInt({ min: 1n, max: 1n << 70n }), { minLength: 1, maxLength: 8 }),
        budget,
        (honest, attackerPkh, attackerSkh, mulePkh, muleSkh, cycles, total) => {
          const used = new Set(
            honest.flatMap((e) => [...e.mints, ...e.burns, ...(e.transfersOut ?? [])].map((h) => `${h.pkh}:${h.skh}`)),
          );
          fc.pre(!used.has(`${attackerPkh}:${attackerSkh}`) && !used.has(`${mulePkh}:${muleSkh}`));
          fc.pre(`${attackerPkh}:${attackerSkh}` !== `${mulePkh}:${muleSkh}`);
          const attack: LpEvent[] = cycles.flatMap((qty, i) => [
            { txHash: `a${i}`, slot: 10 + i * 3, mints: [{ pkh: attackerPkh, skh: attackerSkh, qty }], burns: [] },
            { txHash: `b${i}`, slot: 11 + i * 3, mints: [], burns: [], transfersOut: [{ pkh: attackerPkh, skh: attackerSkh, qty }] },
            { txHash: `c${i}`, slot: 12 + i * 3, mints: [], burns: [{ pkh: mulePkh, skh: muleSkh, qty }] },
          ]);
          const text = (leaves: unknown) => JSON.stringify(leaves, (_, v) => (typeof v === "bigint" ? v.toString() : v));
          return text(attribute([...honest, ...attack], { budget: total, ...window })) === text(attribute(honest, { budget: total, ...window }));
        },
      ),
      { numRuns: 150 },
    );
  });

  it("rejects a negative budget and negative quantities with an error", () => {
    expect(() => attribute([], { budget: -1n, ...window })).toThrow(RangeError);
    fc.assert(
      fc.property(hash28, hash28, fc.bigInt({ min: -(1n << 70n), max: -1n }), (p, s, qty) => {
        const bad: LpEvent = { txHash: "dd".repeat(32), slot: 1, mints: [{ pkh: p, skh: s, qty }], burns: [] };
        expect(() => attribute([bad], { budget: 10n, ...window })).toThrow(RangeError);
      }),
      { numRuns: 50 },
    );
  });
});

describe("quorum: the approval rule for any terms", () => {
  const signers = fc.uniqueArray(hash28, { minLength: 1, maxLength: 9 });

  it("accepts the terms exactly when they are well formed", () => {
    fc.assert(
      fc.property(signers, fc.integer({ min: -3, max: 14 }), (list, threshold) => {
        const valid = threshold >= 1 && threshold <= list.length;
        let accepted = true;
        try {
          checkTerms({ signers: list, threshold });
        } catch {
          accepted = false;
        }
        return accepted === valid;
      }),
      { numRuns: 200 },
    );
  });

  it("rejects duplicated, short or upper-case signers", () => {
    fc.assert(
      fc.property(hash28, (one) => {
        expect(() => checkTerms({ signers: [one, one], threshold: 1 })).toThrow();
        expect(() => checkTerms({ signers: [one.slice(2)], threshold: 1 })).toThrow();
        expect(() => checkTerms({ signers: [one + "ab"], threshold: 1 })).toThrow();
        if (/[a-f]/.test(one)) expect(() => checkTerms({ signers: [one.toUpperCase()], threshold: 1 })).toThrow();
      }),
      { numRuns: 60 },
    );
  });

  it("builds the approval only for a distinct subset that reaches the threshold", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(hash28, { minLength: 2, maxLength: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.array(fc.nat(), { maxLength: 8 }),
        fc.array(hash28, { maxLength: 2 }),
        (list, rawThreshold, picks, strangers) => {
          const threshold = Math.min(rawThreshold, list.length);
          const quorum = quorumScript({ signers: list, threshold }, "preprod");
          const approvers = [...picks.map((p) => list[p % list.length]!), ...strangers];
          const distinct = new Set(approvers).size === approvers.length;
          const inside = approvers.every((a) => list.includes(a));
          const should = distinct && inside && approvers.length >= threshold;
          let built = true;
          try {
            quorumParts(quorum.credential, { quorum, approvers });
          } catch {
            built = false;
          }
          return built === should;
        },
      ),
      { numRuns: 120 },
    );
  });

  it("gives a different script hash for any change in the terms", () => {
    fc.assert(
      fc.property(fc.uniqueArray(hash28, { minLength: 3, maxLength: 6 }), (list) => {
        const base = quorumScript({ signers: list, threshold: 2 }, "preprod").scriptHash;
        const other = quorumScript({ signers: list, threshold: 3 }, "preprod").scriptHash;
        const fewer = quorumScript({ signers: list.slice(0, -1), threshold: 2 }, "preprod").scriptHash;
        const reordered = quorumScript({ signers: [...list].reverse(), threshold: 2 }, "preprod").scriptHash;
        return base !== other && base !== fewer && (list.length < 2 || base !== reordered);
      }),
      { numRuns: 40 },
    );
  });
});
