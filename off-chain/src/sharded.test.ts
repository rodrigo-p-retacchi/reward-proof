import fc from "fast-check";
import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bitmapSet, type RewardLeaf } from "./campaign.js";
import {
  DEFAULT_DISPUTE_BOND,
  DEFAULT_SHARD_COUNT,
  decodeShardedDatum,
  isLeafClaimedInShard,
  partitionShards,
  shardedDatumToData,
  shardForLeaf,
  shardTokenName,
  type ShardedDatum,
} from "./sharded.js";

const CID = "ab".repeat(32);

describe("sharded campaign partitioning and invariants", () => {
  it("encodes and decodes Config (with disputes) and Shard datums losslessly", () => {
    const cfg: ShardedDatum = {
      kind: "config",
      state: {
        campaignId: CID,
        sponsor: { kind: "key", hash: "11".repeat(28) },
        operator: { kind: "script", hash: "22".repeat(28) },
        rewardPolicy: "",
        rewardName: "",
        configReserve: 2_500_000n,
        disputeWindow: 600_000,
        minClaimWindow: 3_600_000,
        claimDeadline: 1_900_000_000_000,
        maxVetoes: 2,
        vetoes: 1,
        shardCount: DEFAULT_SHARD_COUNT,
        totalLeavesCap: 16_384,
        disputeBond: DEFAULT_DISPUTE_BOND,
        maxDisputes: 3,
        disputes: [
          {
            holderPkh: "33".repeat(28),
            holderSkh: "44".repeat(28),
            reasonHash: "55".repeat(32),
            bond: DEFAULT_DISPUTE_BOND,
          },
        ],
        phase: {
          kind: "proposed",
          root: "66".repeat(32),
          totalLeaves: 500,
          totalAmount: 500_000_000n,
          disputeEnd: 1_800_000_000_000,
        },
      },
    };
    const roundCfg = decodeShardedDatum(serializeData(shardedDatumToData(cfg)));
    expect(roundCfg).toEqual(cfg);

    const shard: ShardedDatum = {
      kind: "shard",
      state: {
        campaignId: CID,
        shardIndex: 3,
        leafStart: 96,
        leafEnd: 128,
        reserve: 1_900_000n,
        claimed: "00000000",
      },
    };
    const roundShard = decodeShardedDatum(serializeData(shardedDatumToData(shard)));
    expect(roundShard).toEqual(shard);
  });

  it("derives distinct 64-hex shard token names per shard index", () => {
    const names = Array.from({ length: 16 }, (_, i) => shardTokenName(CID, i));
    expect(new Set(names).size).toBe(16);
    for (const name of names) expect(name).toMatch(/^[0-9a-f]{64}$/);
  });

  it("property: every leaf belongs to exactly one shard, no cross-shard double claim, and sum of shard budgets equals total budget", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 32 }),
        fc.array(fc.bigInt({ min: 1n, max: 50_000_000n }), { minLength: 1, maxLength: 64 }),
        (shardCount, amounts) => {
          const leaves: RewardLeaf[] = amounts.map((amount, index) => ({
            index,
            pkh: (index + 1).toString(16).padStart(56, "0"),
            skh: "00".repeat(28),
            amount,
          }));
          const totalBudget = amounts.reduce((sum, a) => sum + a, 0n);
          const plans = partitionShards({ budget: totalBudget, shardCount, leaves });

          expect(plans).toHaveLength(shardCount);
          const sumBudgets = plans.reduce((sum, p) => sum + p.budget, 0n);
          expect(sumBudgets).toBe(totalBudget);

          // Contiguous non-overlapping ranges covering [0, cap)
          expect(plans[0]!.leafStart).toBe(0);
          for (let i = 1; i < plans.length; i++) {
            expect(plans[i]!.leafStart).toBe(plans[i - 1]!.leafEnd);
          }

          // Every leaf maps to exactly one shard; claiming marks only that shard's bitmap
          const states = plans.map((p) => ({
            campaignId: CID,
            shardIndex: p.shardIndex,
            leafStart: p.leafStart,
            leafEnd: p.leafEnd,
            reserve: p.reserve,
            claimed: p.claimed,
          }));

          for (const leaf of leaves) {
            const owners = states.filter((s) => leaf.index >= s.leafStart && leaf.index < s.leafEnd);
            expect(owners).toHaveLength(1);
            const owner = shardForLeaf(states, leaf.index)!;
            expect(owner).toBe(owners[0]);

            // Leaf is unclaimed initially across every shard
            expect(states.every((s) => !isLeafClaimedInShard(s, leaf.index))).toBe(true);

            // Claiming sets the local bit only on owner
            const localIndex = leaf.index - owner.leafStart;
            owner.claimed = bitmapSet(owner.claimed, localIndex);
            expect(isLeafClaimedInShard(owner, leaf.index)).toBe(true);

            // Other shards still cannot own or claim this leaf
            for (const other of states) {
              if (other === owner) continue;
              expect(leaf.index >= other.leafStart && leaf.index < other.leafEnd).toBe(false);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
