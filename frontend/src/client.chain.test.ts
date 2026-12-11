import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { attribute, treeFor, type CampaignDatum } from "reward-proof-off-chain";
import {
  attributedLeaves,
  leafOf,
  recomputeRoot,
  resolveAttribution,
  toCampaign,
  type ResolvedAttribution,
} from "./client.chain.js";

const alice = { pkh: "10".repeat(28), skh: "00".repeat(28) };
const bob = { pkh: "11".repeat(28), skh: "57".repeat(28) };

const manifest: ResolvedAttribution = {
  lpUnit: "aa".repeat(28) + "4c50",
  fromSlot: 100,
  toSlot: 200,
  budget: 10_000_000n,
  events: [
    { txHash: "01".repeat(32), slot: 100, mints: [{ ...alice, qty: 5n }, { ...bob, qty: 15n }], burns: [] },
  ],
};

const leaves = attribute(manifest.events, { budget: manifest.budget, fromSlot: 100, toSlot: 200 });
const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n);

function datum(phase: CampaignDatum["phase"]): CampaignDatum {
  return {
    campaignId: "ab".repeat(32),
    sponsor: { kind: "key", hash: "cd".repeat(28) },
    operator: { kind: "key", hash: "ef".repeat(28) },
    rewardPolicy: "",
    rewardName: "",
    reserve: 2_000_000n,
    disputeWindow: 60_000,
    minClaimWindow: 60_000,
    claimDeadline: 5_000_000,
    maxVetoes: 2,
    vetoes: 1,
    phase,
    claimed: "00",
  };
}

const proposed = (root: string, totalAmount = total) =>
  datum({ kind: "proposed", root, totalLeaves: leaves.length, totalAmount, disputeEnd: 1_000_000 });

const utxo: UTxO = {
  input: { txHash: "02".repeat(32), outputIndex: 0 },
  output: { address: "addr_test1", amount: [{ unit: "lovelace", quantity: "12000000" }] },
};

describe("toCampaign", () => {
  it("maps a proposed datum", () => {
    const root = treeFor(leaves).root;
    expect(toCampaign("ab".repeat(32), proposed(root), utxo)).toEqual({
      id: "ab".repeat(32),
      sponsor: "cd".repeat(28),
      phase: "proposed",
      rewardUnit: "lovelace",
      balance: 10_000_000n,
      root,
      disputeEnd: 1_000_000,
      claimDeadline: 5_000_000,
      vetoes: 1,
      maxVetoes: 2,
    });
  });

  it("has no root or dispute end outside the proposed phase", () => {
    const campaign = toCampaign("ab".repeat(32), datum({ kind: "vetoed" }), utxo);
    expect(campaign).toMatchObject({ phase: "vetoed", root: null, disputeEnd: null });
  });
});

describe("recomputeRoot", () => {
  it("matches a root built from the same manifest", () => {
    const result = recomputeRoot(manifest, proposed(treeFor(leaves).root));
    expect(result.matches).toBe(true);
    expect(result.recomputed).toBe(result.published);
  });

  it("fails on another root", () => {
    expect(recomputeRoot(manifest, proposed("00".repeat(32))).matches).toBe(false);
  });

  it("fails when the leaves do not add up to the published total", () => {
    expect(recomputeRoot(manifest, proposed(treeFor(leaves).root, total + 1n)).matches).toBe(false);
  });

  it("needs a published root", () => {
    expect(() => recomputeRoot(manifest, datum({ kind: "funded" }))).toThrow("No root");
  });
});

describe("leafOf", () => {
  it("matches both payment and stake key hashes", () => {
    const all = attributedLeaves(manifest);
    expect(leafOf(all, bob)?.pkh).toBe(bob.pkh);
    expect(leafOf(all, { ...bob, skh: "00".repeat(28) })).toBeUndefined();
  });
});

describe("resolveAttribution", () => {
  it("keeps the events of the manifest", async () => {
    const fetcher = { get: async () => { throw new Error("must not fetch"); } };
    const resolved = await resolveAttribution(manifest, fetcher as never);
    expect(resolved.events).toEqual(manifest.events);
  });

  it("reads the events from the chain when the manifest has none", async () => {
    const { events: _events, ...bare } = manifest;
    const calls: string[] = [];
    const fetcher = {
      get: async (path: string) => {
        calls.push(path);
        return [];
      },
    };
    const resolved = await resolveAttribution(bare, fetcher as never);
    expect(resolved.events).toEqual([]);
    expect(calls[0]).toContain(`assets/${manifest.lpUnit}/history`);
  });
});
