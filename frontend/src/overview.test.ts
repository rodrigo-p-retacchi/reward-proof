import { describe, expect, it } from "vitest";
import type { CampaignDatum } from "reward-proof-off-chain";
import { describeStep, newlyClaimed, rewardRows, shorten } from "./overview.js";

function datum(phase: CampaignDatum["phase"], claimed = ""): CampaignDatum {
  return {
    campaignId: "ab".repeat(32),
    sponsor: { kind: "key", hash: "cd".repeat(28) },
    operator: { kind: "key", hash: "cd".repeat(28) },
    rewardPolicy: "",
    rewardName: "",
    reserve: 5_000_000n,
    disputeWindow: 1,
    minClaimWindow: 1,
    claimDeadline: 9,
    maxVetoes: 2,
    vetoes: 0,
    phase,
    claimed,
  };
}

const proposed = (claimed: string) =>
  datum({ kind: "proposed", root: "00".repeat(32), totalLeaves: 2, totalAmount: 3n, disputeEnd: 1 }, claimed);

describe("describeStep", () => {
  it("names each transition", () => {
    expect(describeStep(null, datum({ kind: "funded" }))).toBe("Campaign created and funded");
    expect(describeStep(datum({ kind: "funded" }), proposed("00"))).toBe("Root published");
    expect(describeStep(proposed("00"), datum({ kind: "vetoed" }))).toBe("Root vetoed by the sponsor");
    expect(describeStep(proposed("00"), proposed("40"))).toBe("Reward claimed (leaf 1)");
    expect(describeStep(proposed("40"), null)).toBe("Refunded to the sponsor");
  });
});

it("requires exactly one bitmap addition and no removals", () => {
  expect(newlyClaimed(proposed("00"), proposed("c0"))).toBeNull();
  expect(newlyClaimed(proposed("80"), proposed("40"))).toBeNull();
});

describe("rewardRows", () => {
  const leaves = [
    { index: 0, pkh: "10".repeat(28), skh: "00".repeat(28), amount: 2n },
    { index: 1, pkh: "11".repeat(28), skh: "57".repeat(28), amount: 1n },
  ];

  it("marks claimed leaves from the bitmap and builds preprod addresses", () => {
    const rows = rewardRows(leaves, proposed("80"), 0);
    expect(rows.map((r) => r.claimed)).toEqual([true, false]);
    expect(rows[0]!.address.startsWith("addr_test1")).toBe(true);
  });

  it("shows nothing as claimed before a root is published", () => {
    expect(rewardRows(leaves, datum({ kind: "funded" }), 0).every((r) => !r.claimed)).toBe(true);
  });
});

describe("shorten", () => {
  it("keeps short values and cuts long ones", () => {
    expect(shorten("abc")).toBe("abc");
    expect(shorten("a".repeat(40))).toBe(`${"a".repeat(10)}…${"a".repeat(6)}`);
  });
});
