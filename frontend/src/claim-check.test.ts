import { describe, expect, it, vi } from "vitest";

vi.mock("reward-proof-off-chain", async (importOriginal) => {
  const original = await importOriginal<typeof import("reward-proof-off-chain")>();
  return {
    ...original,
    decodeDatum: (hex: string) => ({ claimed: hex.replace("claimed:", "") }),
  };
});

import { receiptName } from "reward-proof-off-chain";
import { checkClaim, type ChainBlock, type ChainTx, type ClaimContext } from "./claim-check.js";

const campaignId = "ab".repeat(32);
const context: ClaimContext = {
  campaignId,
  campaignAddress: "addr_test1script",
  campaignPolicy: "cc".repeat(28),
  receiptPolicy: "dd".repeat(28),
  rows: [
    { index: 0, address: "addr_test1alice", pkh: "01", skh: "00", amount: 7_000_000n, claimed: true },
    { index: 1, address: "addr_test1bob", pkh: "02", skh: "00", amount: 3_000_000n, claimed: false },
  ],
};
const nft = context.campaignPolicy + campaignId;
const block: ChainBlock = { hash: "ee".repeat(32), height: 100, time: 5_000, latestHeight: 104 };
const spent = "11".repeat(32);

function claimTx(extra: Partial<{ receipt: boolean; paid: string; datumTag: string }> = {}): ChainTx {
  const receipt = extra.receipt === false ? [] : [{ unit: context.receiptPolicy + receiptName(campaignId, 0), quantity: "1" }];
  return {
    inputs: [
      { address: context.campaignAddress, amount: [{ unit: "lovelace", quantity: "50" }, { unit: nft, quantity: "1" }], inline_datum: "claimed:00", tx_hash: spent, output_index: 0 },
    ],
    outputs: [
      { address: context.campaignAddress, amount: [{ unit: "lovelace", quantity: "40" }, { unit: nft, quantity: "1" }], inline_datum: "claimed:80", output_index: 0 },
      { address: "addr_test1alice", amount: [{ unit: "lovelace", quantity: extra.paid ?? "7000000" }, ...receipt], inline_datum: extra.datumTag ?? `d8799f5820${spent}00ff`, output_index: 1 },
    ],
  };
}

describe("checkClaim", () => {
  it("accepts a claim with a receipt and reports the block", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx(), block, context);
    expect(evidence).toMatchObject({ index: 0, holder: "addr_test1alice", amount: 7_000_000n, paid: 7_000_000n, confirmations: 5, blockHeight: 100 });
    expect(evidence.receipt).toBe(context.receiptPolicy + receiptName(campaignId, 0));
    expect(evidence.checks.every((check) => check.passed)).toBe(true);
  });

  it("flags a claim without a receipt", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ receipt: false }), block, context);
    expect(evidence.receipt).toBeNull();
    expect(evidence.checks.find((check) => check.label.includes("receipt"))?.passed).toBe(false);
  });

  it("flags a payout below the leaf amount", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ paid: "6000000" }), block, context);
    expect(evidence.checks.find((check) => check.label.includes("at least"))?.passed).toBe(false);
  });

  it("flags a payout that is not tagged with the spent output", () => {
    const evidence = checkClaim("aa".repeat(32), claimTx({ datumTag: "d87980" }), block, context);
    expect(evidence.checks.find((check) => check.label.includes("tagged"))?.passed).toBe(false);
  });

  it("rejects a transaction that does not spend the campaign", () => {
    expect(() => checkClaim("aa".repeat(32), { inputs: [], outputs: [] }, block, context)).toThrow("does not spend this campaign");
  });

  it("rejects a campaign spend that records no claim", () => {
    const tx = claimTx();
    tx.outputs[0]!.inline_datum = "claimed:00";
    expect(() => checkClaim("aa".repeat(32), tx, block, context)).toThrow("does not record a claim");
  });
});
