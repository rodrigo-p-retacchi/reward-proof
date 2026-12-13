import { deserializeDatum } from "@meshsdk/core";
import { decodeDatum, receiptName, rewardUnit, treeFor } from "reward-proof-off-chain";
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

type TagJson = { constructor?: number | bigint; fields?: { bytes?: string; int?: number | bigint }[] };

const quantityOf = (amount: Amount[], unit: string): bigint =>
  amount.filter((item) => item.unit === unit).reduce((sum, item) => sum + BigInt(item.quantity), 0n);

const holds = (amount: Amount[], unit: string): boolean => quantityOf(amount, unit) > 0n;

export function tagsInput(datum: string | null | undefined, txHash: string, outputIndex: number): boolean {
  if (!datum) return false;
  try {
    const tag = deserializeDatum<TagJson>(datum);
    const [ref, index] = tag.fields ?? [];
    return (
      Number(tag.constructor) === 0 &&
      tag.fields?.length === 2 &&
      ref?.bytes === txHash &&
      index?.int !== undefined &&
      BigInt(index.int) === BigInt(outputIndex)
    );
  } catch {
    return false;
  }
}

function rootMatches(rows: RewardRow[], root: string): boolean {
  try {
    return rows.length > 0 && treeFor(rows.map(({ index, pkh, skh, amount }) => ({ index, pkh, skh, amount }))).root === root;
  } catch {
    return false;
  }
}

export function checkClaim(txHash: string, tx: ChainTx, block: ChainBlock, context: ClaimContext): ClaimEvidence {
  const nft = context.campaignPolicy + context.campaignId;
  const input = tx.inputs.find((item) => item.address === context.campaignAddress && holds(item.amount, nft));
  if (!input?.inline_datum) throw new Error("This transaction does not spend this campaign.");
  const output = tx.outputs.find((item) => item.address === context.campaignAddress && holds(item.amount, nft));
  if (!output?.inline_datum) throw new Error("This transaction does not return the campaign to its script.");

  const before = decodeDatum(input.inline_datum);
  const index = newlyClaimed(before, decodeDatum(output.inline_datum));
  if (index === null) throw new Error("This transaction spends the campaign but does not record a claim.");

  const row = context.rows.find((item) => item.index === index);
  if (!row) throw new Error(`Leaf ${index} is not part of the published split.`);

  const unit = rewardUnit(before);
  const payout = tx.outputs.find((item) => item.address === row.address && tagsInput(item.inline_datum, input.tx_hash, input.output_index));
  const receiptUnit = context.receiptPolicy + receiptName(context.campaignId, index);
  const receipt = payout !== undefined && holds(payout.amount, receiptUnit) ? receiptUnit : null;
  const paid = payout ? quantityOf(payout.amount, unit) : 0n;
  const published = before.phase.kind === "proposed" ? before.phase : null;

  const checks: ClaimCheck[] = [
    { label: "Spends this campaign (matched by its NFT)", passed: true },
    { label: "Records the claim of one leaf in the bitmap", passed: true },
    { label: "The published root matches the recomputed split", passed: published !== null && published.totalLeaves === context.rows.length && rootMatches(context.rows, published.root) },
    { label: "Pays the holder of that leaf, tagged with the spent output", passed: payout !== undefined },
    { label: "Pays at least the leaf amount in the reward unit", passed: paid >= row.amount },
    { label: "Carries the claim receipt in the payout (optional, a claim made for someone else may have none)", passed: receipt !== null, optional: true },
    { label: "Included in a block", passed: block.height > 0 },
  ];

  return {
    txHash,
    rewardUnit: unit,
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
