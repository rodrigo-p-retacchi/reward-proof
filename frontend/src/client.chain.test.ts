import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { attribute, treeFor, type CampaignDatum } from "reward-proof-off-chain";
import {
  latestPublication,
  cachedTransactionReads,
  attributedLeaves,
  ChainCampaignClient,
  leafOf,
  operatorView,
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
    expect(result.breakdown).toHaveLength(2);
    expect(result.breakdown.map((row) => row.net)).toEqual([5n, 15n]);
  });

  it("fails on another root", () => {
    expect(recomputeRoot(manifest, proposed("00".repeat(32))).matches).toBe(false);
  });

  it("fails when the leaves do not add up to the published total", () => {
    expect(recomputeRoot(manifest, proposed(treeFor(leaves).root, total + 1n)).matches).toBe(false);
  });

  it("fails when the true root is published with another leaf count", () => {
    const right = treeFor(leaves).root;
    for (const totalLeaves of [1, leaves.length + 1, 1025]) {
      const result = recomputeRoot(manifest, datum({ kind: "proposed", root: right, totalLeaves, totalAmount: total, disputeEnd: 1_000_000 }));
      expect(result.recomputed).toBe(result.published);
      expect(result.matches).toBe(false);
      expect(result.publishedLeaves).toBe(totalLeaves);
    }
  });

  it("needs a published root", () => {
    expect(() => recomputeRoot(manifest, datum({ kind: "funded" }))).toThrow("No root");
  });

  it("produces byte-identical roots between frontend and off-chain for both v1 and v2", () => {
    const events = [
      { txHash: "a1".repeat(32), slot: 100, mints: [{ ...alice, qty: 600n }], burns: [] },
      { txHash: "a2".repeat(32), slot: 150, mints: [{ ...bob, qty: 600n }], burns: [] },
      { txHash: "a3".repeat(32), slot: 175, mints: [], burns: [{ ...bob, qty: 200n }] },
    ];
    for (const version of [1, 2] as const) {
      const m: ResolvedAttribution = {
        lpUnit: manifest.lpUnit,
        fromSlot: 100,
        toSlot: 199,
        budget: 100_000_000n,
        attributionVersion: version,
        events,
      };
      const offChainLeaves = attribute(events, { budget: m.budget, fromSlot: m.fromSlot, toSlot: m.toSlot, version });
      const offChainRoot = treeFor(offChainLeaves).root;
      const totalAmount = offChainLeaves.reduce((sum, l) => sum + l.amount, 0n);
      const checked = recomputeRoot(
        m,
        datum({ kind: "proposed", root: offChainRoot, totalLeaves: offChainLeaves.length, totalAmount, disputeEnd: 50_000 }),
      );
      expect(checked.recomputed).toBe(offChainRoot);
      expect(checked.matches).toBe(true);
      if (version === 2) {
        expect(checked.breakdown[0]!.weight).toBe(60_000n);
      }
    }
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
    expect(calls[1]).toContain(`assets/${manifest.lpUnit}/transactions`);
  });

  it("includes pre-window balances when verifying a v2 deployment", async () => {
    const { events: _, ...bare } = manifest;
    const fetcher = { get: async (path: string) => {
      if (path.includes("/history")) return [];
      if (path.includes("/transactions")) return [{tx_hash:"early"}];
      if (path === "txs/early") return {slot:1};
      return { inputs:[], outputs:[] };
    }};
    const result = await resolveAttribution({...bare,attributionVersion:2}, fetcher as never);
    expect(result.attributionVersion).toBe(2);
    expect(result.events).toEqual([]);
  });

  it("skips transfer transactions when includeTransfers is false", async () => {
    const { events: _events, ...bare } = manifest;
    const calls: string[] = [];
    const fetcher = {
      get: async (path: string) => {
        calls.push(path);
        return [];
      },
    };
    await resolveAttribution({ ...bare, includeTransfers: false }, fetcher as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(`assets/${manifest.lpUnit}/history`);
  });
});

it.each([1, 2] as const)("reproduces the off-chain v%i root with a late mint", version => {
  const events = [...manifest.events, {...manifest.events[0]!, slot:199, mints:[{...bob,qty:50n}]}];
  const leaves = attribute(events, { budget:manifest.budget, fromSlot:100, toSlot:200, version });
  const expected = treeFor(leaves).root;
  const computed = recomputeRoot({...manifest, events, attributionVersion:version}, proposed(expected, leaves.reduce((n,l)=>n+l.amount,0n)));
  expect(computed.recomputed).toBe(expected);
  expect(computed.matches).toBe(true);
});

describe("operatorView", () => {
  const signers = ["aa".repeat(28), "bb".repeat(28), "cc".repeat(28)];

  it("shows the quorum terms only when they rebuild the operator script hash", async () => {
    const { quorumScript } = await import("reward-proof-off-chain");
    const hash = quorumScript({ signers, threshold: 2 }, "preprod").scriptHash;
    expect(operatorView({ kind: "script", hash }, { signers, threshold: 2 })).toEqual({
      kind: "script",
      hash,
      threshold: 2,
      signers: 3,
      quorumSigners: signers,
    });
    expect(operatorView({ kind: "script", hash }, { signers, threshold: 3 })).toEqual({ kind: "script", hash, threshold: null, signers: null });
    expect(operatorView({ kind: "script", hash: "ff".repeat(28) }, { signers, threshold: 2 }).threshold).toBeNull();
    expect(operatorView({ kind: "script", hash }, undefined).threshold).toBeNull();
  });

  it("never shows quorum terms for a key operator", () => {
    expect(operatorView({ kind: "key", hash: "aa".repeat(28) }, { signers, threshold: 2 })).toEqual({
      kind: "key",
      hash: "aa".repeat(28),
      threshold: null,
      signers: null,
    });
  });

  it("matches the quorum deployed on preprod", async () => {
    const { readFileSync } = await import("node:fs");
    const deployment = JSON.parse(readFileSync(new URL("../../deployments/preprod.json", import.meta.url), "utf8"));
    const { quorumScript } = await import("reward-proof-off-chain");
    expect(quorumScript(deployment.quorum, "preprod").scriptHash).toBe("1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d");
  });
});

describe("ChainCampaignClient.connect", () => {
  it("times out if the wallet enable popup never resolves", async () => {
    const client = new ChainCampaignClient({
      blockfrostUrl: "https://example.invalid/blockfrost",
      enableWallet: () => new Promise(() => {}),
      enableTimeoutMs: 25,
    });
    await expect(client.connect("lace")).rejects.toThrow("Lace did not respond. Open Lace, unlock it and try again.");
  });
});

it("shares concurrent transaction IO and retries a failed read", async () => {
  let calls = 0;
  const reads = cachedTransactionReads({ get: async () => {
    if (++calls === 1) throw new Error("offline");
    return { inputs: [], outputs: [] };
  } });
  const path = "txs/" + "11".repeat(32) + "/utxos";
  await expect(reads.get(path)).rejects.toThrow("offline");
  await Promise.all([reads.get(path), reads.get(path)]);
  expect(calls).toBe(2);
});

it("does not reuse signatures from an earlier publication", () => {
  const rows = [{txHash:"a", root:"r", label:"Root published", time:1, signers:["s"]},
    {txHash:"b", root:"r", label:"Root published", time:2}];
  expect(latestPublication(rows,"b","r")).toEqual(rows[1]);
  expect(latestPublication(rows,"c","r")).toBeUndefined();
});
