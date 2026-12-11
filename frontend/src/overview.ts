import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { bitmapIsSet, NO_STAKE, type CampaignDatum, type RewardLeaf } from "reward-proof-off-chain";
import type { RewardRow } from "./client.js";

export function addressOf(leaf: Pick<RewardLeaf, "pkh" | "skh">, networkId: number): string {
  return serializeAddressObj(pubKeyAddress(leaf.pkh, leaf.skh === NO_STAKE ? undefined : leaf.skh), networkId);
}

export function rewardRows(leaves: RewardLeaf[], datum: CampaignDatum, networkId: number): RewardRow[] {
  const published = datum.phase.kind === "proposed";
  return leaves.map((leaf) => ({
    index: leaf.index,
    address: addressOf(leaf, networkId),
    pkh: leaf.pkh,
    skh: leaf.skh,
    amount: leaf.amount,
    claimed: published && bitmapIsSet(datum.claimed, leaf.index),
  }));
}

export function newlyClaimed(prev: CampaignDatum, next: CampaignDatum): number | null {
  const bits = next.claimed.length * 4;
  for (let index = 0; index < bits; index++) {
    if (bitmapIsSet(next.claimed, index) && !(index < prev.claimed.length * 4 && bitmapIsSet(prev.claimed, index))) {
      return index;
    }
  }
  return null;
}

export function describeStep(prev: CampaignDatum | null, next: CampaignDatum | null): string {
  if (next === null) return "Refunded to the sponsor";
  if (prev === null) return "Campaign created and funded";
  if (next.phase.kind === "vetoed") return "Root vetoed by the sponsor";
  if (next.phase.kind === "proposed") {
    if (prev.phase.kind !== "proposed") return "Root published";
    const index = newlyClaimed(prev, next);
    if (index !== null) return `Reward claimed (leaf ${index})`;
  }
  return "Campaign updated";
}

export function shorten(value: string, head = 10, tail = 6): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}
