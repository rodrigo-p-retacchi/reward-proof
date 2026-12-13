import { deserializeDatum } from "@meshsdk/core";
import { decodeDatum, decodeShardedDatum, receiptName, rewardUnit, shardedRewardUnit, shardTokenName, treeFor } from "reward-proof-off-chain";
import type { ClaimEvidence, ClaimCheck, RewardRow } from "./client.js";
import { newlyClaimed } from "./overview.js";

type Amount = { unit: string; quantity: string };
type ChainInput = { address: string; amount: Amount[]; inline_datum?: string | null; tx_hash: string; output_index: number; reference?: boolean };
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
  const spentInputs = tx.inputs.filter((item) => !item.reference);
  const input = spentInputs.find((item) => item.address === context.campaignAddress && holds(item.amount, nft));
  if (input?.inline_datum) {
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

  for (const item of spentInputs) {
    if (item.address !== context.campaignAddress || !item.inline_datum) continue;
    let decoded;
    try {
      decoded = decodeShardedDatum(item.inline_datum);
    } catch {
      continue;
    }
    if (decoded.kind !== "shard" || decoded.state.campaignId.toLowerCase() !== context.campaignId.toLowerCase()) continue;
    const shardNft = context.campaignPolicy + shardTokenName(decoded.state.campaignId, decoded.state.shardIndex);
    if (!holds(item.amount, shardNft)) continue;
    const out = tx.outputs.find((o) => o.address === context.campaignAddress && holds(o.amount, shardNft));
    if (!out?.inline_datum) throw new Error("This transaction does not return the campaign shard to its script.");
    const nextDecoded = decodeShardedDatum(out.inline_datum);
    if (nextDecoded.kind !== "shard") throw new Error("Shard output has an invalid datum.");
    const localIdx = newlyClaimed(decoded.state, nextDecoded.state);
    if (localIdx === null) throw new Error("This transaction spends a shard but does not record a claim.");
    const index = decoded.state.leafStart + localIdx;
    const row = context.rows.find((r) => r.index === index);
    if (!row) throw new Error(`Leaf ${index} is not part of the published split.`);

    const configRef = tx.inputs.find((inp) => inp.address === context.campaignAddress && holds(inp.amount, nft) && inp.inline_datum);
    let published: { root: string; totalLeaves: number } | null = null;
    let unit = "lovelace";
    if (configRef?.inline_datum) {
      try {
        const cfg = decodeShardedDatum(configRef.inline_datum);
        if (cfg.kind === "config") {
          unit = shardedRewardUnit(cfg.state);
          if (cfg.state.phase.kind === "proposed") published = cfg.state.phase;
        }
      } catch {
        // leave default
      }
    }

    const payout = tx.outputs.find((o) => o.address === row.address && tagsInput(o.inline_datum, item.tx_hash, item.output_index));
    const receiptUnit = context.receiptPolicy + receiptName(context.campaignId, index);
    const receipt = payout !== undefined && holds(payout.amount, receiptUnit) ? receiptUnit : null;
    const paid = payout ? quantityOf(payout.amount, unit) : 0n;

    const checks: ClaimCheck[] = [
      { label: `Spends shard #${decoded.state.shardIndex} of this campaign (matched by its shard NFT)`, passed: true },
      { label: "Records the claim of one leaf in the shard bitmap", passed: true },
      {
        label: "The published root matches the recomputed split",
        passed: published !== null && published.totalLeaves === context.rows.length && rootMatches(context.rows, published.root),
      },
      { label: "Pays the holder of that leaf, tagged with the spent shard output", passed: payout !== undefined },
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

  throw new Error("This transaction does not spend this campaign.");
}
