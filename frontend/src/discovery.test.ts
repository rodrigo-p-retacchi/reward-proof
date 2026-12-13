import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { datumToData, shardedDatumToData, type CampaignDatum, type ShardedDatum } from "reward-proof-off-chain";

import type { PreprodDeployment } from "./deployment.js";
import { discoverCampaignsFromChain, HIDDEN_CAMPAIGNS, mergeCampaignChoices, parseDiscoveredShardedUtxos, parseDiscoveredUtxos, type AddressUtxoRow } from "./discovery.js";
import {
  buildDeployCommand,
  loadMyDeploys,
  loadPendingDeploys,
  MY_DEPLOYS_KEY,
  PENDING_DEPLOYS_KEY,
  pruneIndexedDeploys,
  savePendingDeploy,
  type PendingDeploy,
} from "./pending-deploy.js";

const POLICY = "c3ea44834833e88d25563665648291aa6bfd45df66d718401c794189";
const SEED_ID = "6df71a2d52e648ac4075871fa1443f302da1241b3a23fbeb4bfe40cfc1d3cc6d";
const CHAIN_NEW_ID = "99".repeat(32);
const PENDING_ID = "77".repeat(32);
const SPONSOR = "a24cdb1b05a9da1d68456287adeec933316a853928212334899bfa44";

function encodeCampaignDatum(campaignId: string, phase: CampaignDatum["phase"] = { kind: "funded" }): string {
  const datum: CampaignDatum = {
    campaignId,
    sponsor: { kind: "key", hash: SPONSOR },
    operator: { kind: "key", hash: SPONSOR },
    rewardPolicy: "",
    rewardName: "",
    reserve: 12_000_000n,
    disputeWindow: 600_000,
    minClaimWindow: 3_600_000,
    claimDeadline: 1_900_000_000_000,
    maxVetoes: 2,
    vetoes: 0,
    phase,
    claimed: "",
  };
  return serializeData(datumToData(datum));
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

const seedDeployment: PreprodDeployment = {
  campaignId: SEED_ID,
  settings: {
    seedUtxo: { txHash: "aa".repeat(32), outputIndex: 0 },
    authKeyHash: SPONSOR,
    applyDelay: 0,
  },
  attribution: {
    lpUnit: "66".repeat(28) + "4c50",
    fromSlot: 0,
    toSlot: 100,
    budget: 100_000_000n,
    attributionVersion: 1,
  },
  campaigns: [
    {
      label: "Active · quorum + veto (6df71a2d…)",
      campaignId: SEED_ID,
      attribution: { lpUnit: "66".repeat(28) + "4c50", fromSlot: 0, toSlot: 100, budget: 100_000_000n, attributionVersion: 1 },
    },
  ],
};

describe("on-chain campaign discovery", () => {
  it("discovers valid campaign UTxOs and skips junk, bad datums, and mismatched ids", async () => {
    const rows: AddressUtxoRow[] = [
      {
        tx_hash: "11".repeat(32),
        output_index: 0,
        amount: [{ unit: "lovelace", quantity: "50000000" }, { unit: POLICY + SEED_ID, quantity: "1" }],
        inline_datum: encodeCampaignDatum(SEED_ID),
      },
      {
        tx_hash: "22".repeat(32),
        output_index: 0,
        amount: [{ unit: "lovelace", quantity: "32000000" }, { unit: POLICY + CHAIN_NEW_ID, quantity: "1" }],
        inline_datum: encodeCampaignDatum(CHAIN_NEW_ID, { kind: "vetoed" }),
      },
      {
        // Junk UTxO with no campaign NFT
        tx_hash: "33".repeat(32),
        output_index: 0,
        amount: [{ unit: "lovelace", quantity: "2000000" }],
        inline_datum: encodeCampaignDatum("44".repeat(32)),
      },
      {
        // Malformed inline datum
        tx_hash: "44".repeat(32),
        output_index: 0,
        amount: [{ unit: POLICY + "55".repeat(32), quantity: "1" }],
        inline_datum: "not-cbor",
      },
      {
        // NFT name does not match datum.campaignId
        tx_hash: "55".repeat(32),
        output_index: 0,
        amount: [{ unit: POLICY + "66".repeat(32), quantity: "1" }],
        inline_datum: encodeCampaignDatum("88".repeat(32)),
      },
    ];

    const calls: string[] = [];
    const discovered = await discoverCampaignsFromChain(
      {
        get: async (path) => {
          calls.push(path);
          return rows;
        },
      },
      "addr_test1script",
      POLICY,
    );

    expect(calls).toEqual(["addresses/addr_test1script/utxos?page=1&count=100"]);
    expect(discovered.map((c) => c.campaignId)).toEqual([SEED_ID, CHAIN_NEW_ID]);
    expect(discovered[1]!.datum?.phase.kind).toBe("vetoed");
  });

  it("merges seed records, newly discovered chain campaigns, and unindexed pending deploys", () => {
    const discovered = parseDiscoveredUtxos(
      [
        {
          tx_hash: "11".repeat(32),
          output_index: 0,
          amount: [{ unit: POLICY + SEED_ID, quantity: "1" }],
          inline_datum: encodeCampaignDatum(SEED_ID),
        },
        {
          tx_hash: "22".repeat(32),
          output_index: 0,
          amount: [{ unit: POLICY + CHAIN_NEW_ID, quantity: "1" }],
          inline_datum: encodeCampaignDatum(CHAIN_NEW_ID),
        },
      ],
      POLICY,
    );

    const pending: PendingDeploy[] = [
      {
        campaignId: PENDING_ID,
        txHash: "ab".repeat(32),
        label: "v2 · fresh deploy",
        budget: "20000000",
        disputeSec: 600,
        durationSec: 86400,
        maxVetoes: 2,
        attributionVersion: 2,
        lpUnit: seedDeployment.attribution.lpUnit,
        fromSlot: 0,
        toSlot: 100,
        command: 'just deploy-campaign 2 20000000 600 86400 --label "v2 · fresh deploy"',
        createdAt: 1000,
      },
    ];

    const choices = mergeCampaignChoices(seedDeployment, discovered, pending);
    expect(choices.map((c) => c.id)).toEqual([SEED_ID, CHAIN_NEW_ID, PENDING_ID]);
    expect(choices[0]!.label).toBe("Active · quorum + veto (6df71a2d…)");
    expect(choices[1]!.label).toBe("On-chain · Funded (99999999…)");
    expect(choices[2]!.label).toContain("Waiting for confirmation…");
    expect(choices[2]!.pending).toBe(true);
  });

  it("keeps pending deploy tx hash in localStorage until indexed and prunes it once discovered", () => {
    const storage = memoryStorage();
    const record: PendingDeploy = {
      campaignId: CHAIN_NEW_ID,
      txHash: "cd".repeat(32),
      label: "v2 · demo",
      budget: "25000000",
      disputeSec: 600,
      durationSec: 86400,
      maxVetoes: 2,
      attributionVersion: 2,
      lpUnit: seedDeployment.attribution.lpUnit,
      fromSlot: 0,
      toSlot: 200,
      command: buildDeployCommand({
        attributionVersion: 2,
        budget: 25_000_000n,
        disputeSec: 600,
        durationSec: 86400,
        label: "v2 · demo",
        useQuorum: true,
      }),
      createdAt: 1000,
    };

    savePendingDeploy(record, storage);
    expect(loadPendingDeploys(storage)).toHaveLength(1);
    expect(loadPendingDeploys(storage)[0]!.txHash).toBe("cd".repeat(32));
    expect(record.command).toBe('just deploy-campaign 2 25000000 600 86400 --label "v2 · demo" --quorum');

    // Before indexed: stays in storage
    expect(pruneIndexedDeploys(new Set([SEED_ID]), storage)).toHaveLength(1);
    expect(storage.getItem(PENDING_DEPLOYS_KEY)).not.toBeNull();

    // Once discovered on chain: pruned from localStorage
    expect(pruneIndexedDeploys(new Set([SEED_ID, CHAIN_NEW_ID]), storage)).toEqual([]);
    expect(storage.getItem(PENDING_DEPLOYS_KEY)).toBeNull();
  });

  it("discovers sharded Config UTxOs and skips Shard UTxOs", () => {
    const SHARDED_POLICY = "44c9547878b82cd721e351674abfe3b297b37a2e92ce26ab5f5716bc";
    const SHARDED_ID = "aa".repeat(32);
    const configDatum: ShardedDatum = {
      kind: "config",
      state: {
        campaignId: SHARDED_ID,
        sponsor: { kind: "key", hash: SPONSOR },
        operator: { kind: "key", hash: SPONSOR },
        rewardPolicy: "",
        rewardName: "",
        configReserve: 2_500_000n,
        disputeWindow: 600_000,
        minClaimWindow: 3_600_000,
        claimDeadline: 1_900_000_000_000,
        maxVetoes: 2,
        vetoes: 0,
        shardCount: 16,
        totalLeavesCap: 16_384,
        disputeBond: 5_000_000n,
        maxDisputes: 3,
        disputes: [],
        phase: { kind: "funded" },
      },
    };
    const shardDatum: ShardedDatum = {
      kind: "shard",
      state: {
        campaignId: SHARDED_ID,
        shardIndex: 0,
        leafStart: 0,
        leafEnd: 1024,
        reserve: 1_900_000n,
        claimed: "00".repeat(128),
      },
    };
    const found = parseDiscoveredShardedUtxos(
      [
        {
          tx_hash: "11".repeat(32),
          output_index: 0,
          amount: [{ unit: "lovelace", quantity: "2500000" }, { unit: SHARDED_POLICY + SHARDED_ID, quantity: "1" }],
          inline_datum: serializeData(shardedDatumToData(configDatum)),
        },
        {
          tx_hash: "11".repeat(32),
          output_index: 1,
          amount: [{ unit: "lovelace", quantity: "5000000" }, { unit: SHARDED_POLICY + "bb".repeat(32), quantity: "1" }],
          inline_datum: serializeData(shardedDatumToData(shardDatum)),
        },
      ],
      SHARDED_POLICY,
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.campaignId).toBe(SHARDED_ID);
    expect(found[0]!.sharded).toBe(true);
    expect(found[0]!.shardCount).toBe(16);
  });

  describe("which on-chain campaigns the selector shows", () => {
    const strayId = [...HIDDEN_CAMPAIGNS][0]!;
    const otherId = "55".repeat(32);
    const mineId = "66".repeat(32);
    const discovered = [strayId, otherId, mineId].map((campaignId) => ({ campaignId, phase: { kind: "funded" as const }, sharded: false }));

    it("lists campaigns created from any browser, but not the hidden test deploys", () => {
      const choices = mergeCampaignChoices(seedDeployment, discovered as never, []);
      expect(choices.map((c) => c.id)).toEqual([SEED_ID, otherId, mineId]);
    });

    it("uses the name given at deploy time for campaigns created from this browser", () => {
      const choices = mergeCampaignChoices(seedDeployment, discovered as never, [], { mine: [{ campaignId: mineId, label: "LP rewards Dec 13" }] });
      expect(choices.find((c) => c.id === mineId)!.label).toBe("LP rewards Dec 13");
    });

    it("lists a hidden campaign when the URL opens it", () => {
      const choices = mergeCampaignChoices(seedDeployment, discovered as never, [], { selected: strayId.toUpperCase() });
      expect(choices.map((c) => c.id)).toContain(strayId);
    });

    it("remembers a deploy after it is indexed, and the record survives pruning", () => {
      const storage = memoryStorage();
      savePendingDeploy(
        {
          campaignId: mineId, txHash: "ef".repeat(32), label: "LP rewards Dec 13", budget: "20000000", disputeSec: 600, durationSec: 86400,
          maxVetoes: 2, attributionVersion: 2, lpUnit: seedDeployment.attribution.lpUnit, fromSlot: 0, toSlot: 10, command: "just deploy-campaign", createdAt: 1,
        },
        storage,
      );
      pruneIndexedDeploys(new Set([mineId]), storage);
      expect(loadPendingDeploys(storage)).toEqual([]);
      expect(loadMyDeploys(storage)).toEqual([{ campaignId: mineId, label: "LP rewards Dec 13" }]);
      storage.setItem(MY_DEPLOYS_KEY, "not json");
      expect(loadMyDeploys(storage)).toEqual([]);
    });
  });
});
