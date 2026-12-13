import { decodeDatum, decodeShardedDatum, type CampaignDatum, type ConfigState } from "reward-proof-off-chain";

import type { CampaignChoice } from "./client.js";
import type { PreprodDeployment } from "./deployment.js";
import { shorten } from "./format.js";
import type { MyDeploy, PendingDeploy } from "./pending-deploy.js";

export type AddressUtxoRow = {
  tx_hash: string;
  output_index: number;
  amount: { unit: string; quantity: string }[];
  inline_datum?: string | null;
};

export type DiscoveredCampaign = {
  campaignId: string;
  phase: CampaignDatum["phase"]["kind"];
  sharded?: boolean;
  shardCount?: number;
  datum?: CampaignDatum;
  config?: ConfigState;
  txHash: string;
  outputIndex: number;
};

const MAX_DISCOVERY_PAGES = 5;

function phaseTag(phase: CampaignDatum["phase"]["kind"]): string {
  if (phase === "funded") return "Funded";
  if (phase === "vetoed") return "Vetoed";
  return "Proposed";
}

export function parseDiscoveredUtxos(
  rows: AddressUtxoRow[],
  policyId: string,
): DiscoveredCampaign[] {
  const prefix = policyId.toLowerCase();
  const seen = new Set<string>();
  const found: DiscoveredCampaign[] = [];

  for (const row of rows) {
    if (!row.inline_datum) continue;
    const nft = row.amount.find(
      (asset) =>
        asset.unit.toLowerCase().startsWith(prefix) &&
        asset.unit.length === prefix.length + 64 &&
        asset.quantity === "1",
    );
    if (!nft) continue;
    const campaignId = nft.unit.slice(prefix.length).toLowerCase();
    if (seen.has(campaignId)) continue;
    let datum: CampaignDatum;
    try {
      datum = decodeDatum(row.inline_datum);
    } catch {
      continue;
    }
    if (datum.campaignId.toLowerCase() !== campaignId) continue;
    seen.add(campaignId);
    found.push({
      campaignId,
      phase: datum.phase.kind,
      sharded: false,
      datum,
      txHash: row.tx_hash,
      outputIndex: row.output_index,
    });
  }

  return found;
}

export function parseDiscoveredShardedUtxos(
  rows: AddressUtxoRow[],
  policyId: string,
): DiscoveredCampaign[] {
  const prefix = policyId.toLowerCase();
  const seen = new Set<string>();
  const found: DiscoveredCampaign[] = [];

  for (const row of rows) {
    if (!row.inline_datum) continue;
    let decoded: ReturnType<typeof decodeShardedDatum>;
    try {
      decoded = decodeShardedDatum(row.inline_datum);
    } catch {
      continue;
    }
    if (decoded.kind !== "config") continue;
    const campaignId = decoded.state.campaignId.toLowerCase();
    const expectedUnit = prefix + campaignId;
    const hasNft = row.amount.some((a) => a.unit.toLowerCase() === expectedUnit && a.quantity === "1");
    if (!hasNft || seen.has(campaignId)) continue;
    seen.add(campaignId);
    found.push({
      campaignId,
      phase: decoded.state.phase.kind,
      sharded: true,
      shardCount: decoded.state.shardCount,
      config: decoded.state,
      txHash: row.tx_hash,
      outputIndex: row.output_index,
    });
  }

  return found;
}

export async function discoverShardedCampaignsFromChain(
  fetcher: { get: (path: string) => Promise<unknown> },
  contractAddress: string,
  policyId: string,
): Promise<DiscoveredCampaign[]> {
  const rows: AddressUtxoRow[] = [];
  for (let page = 1; page <= MAX_DISCOVERY_PAGES; page++) {
    const batch = (await fetcher.get(
      `addresses/${contractAddress}/utxos?page=${page}&count=100`,
    )) as AddressUtxoRow[];
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < 100) break;
  }
  return parseDiscoveredShardedUtxos(rows, policyId);
}

export async function discoverCampaignsFromChain(
  fetcher: { get: (path: string) => Promise<unknown> },
  contractAddress: string,
  policyId: string,
): Promise<DiscoveredCampaign[]> {
  const rows: AddressUtxoRow[] = [];
  for (let page = 1; page <= MAX_DISCOVERY_PAGES; page++) {
    const batch = (await fetcher.get(
      `addresses/${contractAddress}/utxos?page=${page}&count=100`,
    )) as AddressUtxoRow[];
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < 100) break;
  }
  return parseDiscoveredUtxos(rows, policyId);
}

export function mergeCampaignChoices(
  deployment: PreprodDeployment,
  discovered: DiscoveredCampaign[],
  pending: PendingDeploy[],
  visible: { mine?: readonly MyDeploy[]; selected?: string | null } = {},
): CampaignChoice[] {
  const choices: CampaignChoice[] = [];
  const seen = new Set<string>();

  const seedEntries =
    deployment.campaigns && deployment.campaigns.length > 0
      ? deployment.campaigns.map((entry) => ({ id: entry.campaignId, label: entry.label }))
      : [{ id: deployment.campaignId, label: `Campaign (${shorten(deployment.campaignId, 8, 0)})` }];

  const seedLabels = new Map(seedEntries.map((entry) => [entry.id.toLowerCase(), entry.label]));
  const pendingById = new Map(pending.map((entry) => [entry.campaignId.toLowerCase(), entry]));

  // Keep seed entries first in deterministic order.
  for (const entry of seedEntries) {
    const key = entry.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({ id: entry.id, label: entry.label });
  }

  // Campaigns found on chain show only when this browser created them or the URL asks for one:
  // anyone can lock a campaign at the script address, and stray test deploys would crowd the list.
  const mineLabels = new Map((visible.mine ?? []).map((entry) => [entry.campaignId.toLowerCase(), entry.label]));
  const selected = visible.selected?.trim().toLowerCase() || null;
  for (const item of discovered) {
    const key = item.campaignId.toLowerCase();
    if (seen.has(key)) continue;
    if (!mineLabels.has(key) && key !== selected) continue;
    seen.add(key);
    const pendingMatch = pendingById.get(key);
    const label =
      seedLabels.get(key) ??
      (mineLabels.get(key)?.trim() || undefined) ??
      pendingMatch?.label ??
      `${item.sharded ? `Sharded (${item.shardCount ?? 16}x)` : "On-chain"} · ${phaseTag(item.phase)} (${shorten(item.campaignId, 8, 0)})`;
    choices.push({ id: item.campaignId, label });
  }

  // Show pending deploys not yet indexed on-chain so the user sees confirmation progress.
  for (const item of pending) {
    const key = item.campaignId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({
      id: item.campaignId,
      label: `${item.label} · Waiting for confirmation…`,
      pending: true,
      txHash: item.txHash,
    });
  }

  return choices;
}
