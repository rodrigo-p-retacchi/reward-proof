import { mConStr0, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { datumToData, receiptName, treeFor, type CampaignDatum } from "reward-proof-off-chain";

import { checkClaim, tagsInput, type ChainBlock, type ChainTx, type ClaimContext } from "./claim-check.js";
import type { RewardRow } from "./client.js";

const campaignId = "ab".repeat(32);
const token = "cc".repeat(28) + "4c50";
const rows: RewardRow[] = [
  { index: 0, address: "addr_test1alice", pkh: "01".repeat(28), skh: "00".repeat(28), amount: 7_000_000n, claimed: true },
  { index: 1, address: "addr_test1bob", pkh: "02".repeat(28), skh: "00".repeat(28), amount: 3_000_000n, claimed: false },
];
const root = treeFor(rows.map(({ index, pkh, skh, amount }) => ({ index, pkh, skh, amount }))).root;
const context: ClaimContext = {
  campaignId,
  campaignAddress: "addr_test1script",
  campaignPolicy: "ee".repeat(28),
  receiptPolicy: "dd".repeat(28),
  rows,
};
const nft = context.campaignPolicy + campaignId;
const block: ChainBlock = { hash: "ee".repeat(32), height: 100, time: 5_000, latestHeight: 104 };
const spent = "11".repeat(32);

function datum(claimed: string, overrides: Partial<CampaignDatum> = {}): string {
  const value: CampaignDatum = {
    campaignId,
    sponsor: { kind: "key", hash: "51".repeat(28) },
    operator: { kind: "key", hash: "0b".repeat(28) },
    rewardPolicy: "",
    rewardName: "",
    reserve: 5_000_000n,
    disputeWindow: 1000,
    minClaimWindow: 1000,
    claimDeadline: 1_800_000_000_000,
    maxVetoes: 2,
    vetoes: 0,
    phase: { kind: "proposed", root, totalLeaves: 2, totalAmount: 10_000_000n, disputeEnd: 1_700_000_000_000 },
    claimed,
    ...overrides,
  };
  return serializeData(datumToData(value));
}

const tag = (txHash: string, index: number) => serializeData(mConStr0([txHash, index]));

type Options = { receipt?: boolean; paid?: { unit: string; quantity: string }[]; datumTag?: string; reward?: Partial<CampaignDatum>; spentIndex?: number };

function claimTx(options: Options = {}): ChainTx {
  const receipt = options.receipt === false ? [] : [{ unit: context.receiptPolicy + receiptName(campaignId, 0), quantity: "1" }];
  return {
    inputs: [
      {
        address: context.campaignAddress,
        amount: [{ unit: "lovelace", quantity: "50" }, { unit: nft, quantity: "1" }],
        inline_datum: datum("00", options.reward),
        tx_hash: spent,
        output_index: options.spentIndex ?? 0,
      },
    ],
    outputs: [
      { address: context.campaignAddress, amount: [{ unit: "lovelace", quantity: "40" }, { unit: nft, quantity: "1" }], inline_datum: datum("80", options.reward), output_index: 0 },
      {
        address: "addr_test1alice",
        amount: [...(options.paid ?? [{ unit: "lovelace", quantity: "7000000" }]), ...receipt],
        inline_datum: options.datumTag ?? tag(spent, 0),
        output_index: 1,
      },
    ],
  };
}

const find = (evidence: ReturnType<typeof checkClaim>, text: string) => evidence.checks.find((check) => check.label.includes(text));

describe("checkClaim", () => {
  it("accepts a claim with a receipt and reports the block", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx(), block, context);
    expect(evidence).toMatchObject({ index: 0, holder: "addr_test1alice", amount: 7_000_000n, paid: 7_000_000n, confirmations: 5, blockHeight: 100 });
    expect(evidence.rewardUnit).toBe("lovelace");
    expect(evidence.receipt).toBe(context.receiptPolicy + receiptName(campaignId, 0));
    expect(evidence.checks.every((check) => check.passed)).toBe(true);
  });

  it("marks a missing receipt as an optional check, not a failure", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ receipt: false }), block, context);
    expect(evidence.receipt).toBeNull();
    expect(find(evidence, "receipt")).toMatchObject({ passed: false, optional: true });
    expect(evidence.checks.every((check) => check.passed || check.optional)).toBe(true);
  });

  it("flags a payout below the leaf amount", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ paid: [{ unit: "lovelace", quantity: "6000000" }] }), block, context);
    expect(find(evidence, "at least")?.passed).toBe(false);
  });

  it("reads the reward token, not lovelace, in a token campaign", () => {
    const reward = { rewardPolicy: token.slice(0, 56), rewardName: token.slice(56) };
    const ada = checkClaim("aa".repeat(32), claimTx({ reward, paid: [{ unit: "lovelace", quantity: "9000000" }] }), block, context);
    expect(ada.paid).toBe(0n);
    expect(find(ada, "at least")?.passed).toBe(false);
    const tokens = checkClaim(
      "aa".repeat(32),
      claimTx({ reward, paid: [{ unit: "lovelace", quantity: "1500000" }, { unit: token, quantity: "7000000" }] }),
      block,
      context,
    );
    expect(tokens.paid).toBe(7_000_000n);
    expect(find(tokens, "at least")?.passed).toBe(true);
  });

  it("flags a payout tagged with another output of the same transaction", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ datumTag: tag(spent, 1) }), block, context);
    expect(find(evidence, "tagged")?.passed).toBe(false);
  });

  it("flags a payout whose datum only contains the hash as text", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ datumTag: serializeData(mConStr0([spent + "00", 0])) }), block, context);
    expect(find(evidence, "tagged")?.passed).toBe(false);
  });

  it("flags a published root that the split does not reproduce", () => {
    const other = { phase: { kind: "proposed" as const, root: "99".repeat(32), totalLeaves: 2, totalAmount: 10_000_000n, disputeEnd: 1 } };
    const evidence = checkClaim("aa".repeat(32), claimTx({ reward: other }), block, context);
    expect(find(evidence, "root")?.passed).toBe(false);
  });

  it("flags the true root published with another leaf count", () => {
    const other = { phase: { kind: "proposed" as const, root, totalLeaves: 3, totalAmount: 10_000_000n, disputeEnd: 1 } };
    const evidence = checkClaim("aa".repeat(32), claimTx({ reward: other }), block, context);
    expect(find(evidence, "root")?.passed).toBe(false);
  });

  it("rejects a transaction that does not spend the campaign", () => {
    expect(() => checkClaim("aa".repeat(32), { inputs: [], outputs: [] }, block, context)).toThrow("does not spend this campaign");
  });

  it("rejects a campaign spend that records no claim", () => {
    const tx = claimTx();
    tx.outputs[0]!.inline_datum = datum("00");
    expect(() => checkClaim("aa".repeat(32), tx, block, context)).toThrow("does not record a claim");
  });
});

describe("tagsInput", () => {
  it("matches the exact output reference and nothing else", () => {
    expect(tagsInput(tag(spent, 3), spent, 3)).toBe(true);
    expect(tagsInput(tag(spent, 3), spent, 2)).toBe(false);
    expect(tagsInput(tag("22".repeat(32), 3), spent, 3)).toBe(false);
    expect(tagsInput("zz", spent, 3)).toBe(false);
    expect(tagsInput(null, spent, 3)).toBe(false);
  });
});
