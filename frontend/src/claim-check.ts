import { receiptName } from "reward-proof-off-chain";
import { decodeDatum } from "reward-proof-off-chain";
import type { ClaimEvidence, ClaimCheck, RewardRow } from "./client.js";
import { newlyClaimed } from "./overview.js";

type Amount = { unit: string; quantity: string };
type ChainInput = { address: string; amount: Amount[]; inline_datum?: string | null; tx_hash: string; output_index: number };
type ChainOutput = { address: string; amount: Amount[]; inline_datum?: string | null; output_index: number };

export type ChainTx = { inputs: ChainInput[]; outputs: ChainOutput[] };
export type ChainBlock = { hash: string; height: number; time: number; latestHeight: number };

export type ClaimContext = {
  campaignId: string;
  campaignAddress: string;
  campaignPolicy: string;
  receiptPolicy: string;
  rows: RewardRow[];
};

const holds = (amount: Amount[], unit: string): boolean => amount.some((item) => item.unit === unit && item.quantity !== "0");
const lovelaceOf = (amount: Amount[]): bigint => BigInt(amount.find((item) => item.unit === "lovelace")?.quantity ?? "0");

export function checkClaim(txHash: string, tx: ChainTx, block: ChainBlock, context: ClaimContext): ClaimEvidence {
  const nft = context.campaignPolicy + context.campaignId;
  const input = tx.inputs.find((item) => item.address === context.campaignAddress && holds(item.amount, nft));
  if (!input?.inline_datum) throw new Error("This transaction does not spend this campaign.");
  const output = tx.outputs.find((item) => item.address === context.campaignAddress && holds(item.amount, nft));
  if (!output?.inline_datum) throw new Error("This transaction does not return the campaign to its script.");

  const index = newlyClaimed(decodeDatum(input.inline_datum), decodeDatum(output.inline_datum));
  if (index === null) throw new Error("This transaction spends the campaign but does not record a claim.");

  const row = context.rows.find((item) => item.index === index);
  if (!row) throw new Error(`Leaf ${index} is not part of the published split.`);

  const payout = tx.outputs.find((item) => item.address === row.address && item.inline_datum?.includes(input.tx_hash));
  const receiptUnit = context.receiptPolicy + receiptName(context.campaignId, index);
  const receipt = payout !== undefined && holds(payout.amount, receiptUnit) ? receiptUnit : null;
  const paid = payout ? lovelaceOf(payout.amount) : 0n;

  const checks: ClaimCheck[] = [
    { label: "Spends this campaign (matched by its NFT)", passed: true },
    { label: "Records the claim of one leaf in the bitmap", passed: true },
    { label: "Pays the holder of that leaf, tagged with the spent output", passed: payout !== undefined },
    { label: "Pays at least the leaf amount", passed: paid >= row.amount },
    { label: "Carries the claim receipt in the payout", passed: receipt !== null },
    { label: "Included in a block", passed: block.height > 0 },
  ];

  return {
    txHash,
    campaignId: context.campaignId,
    index,
    holder: row.address,
    amount: row.amount,
    paid,
    receipt,
    blockHash: block.hash,
    blockHeight: block.height,
    confirmations: Math.max(0, block.latestHeight - block.height + 1),
    time: block.time,
    checks,
  };
}
