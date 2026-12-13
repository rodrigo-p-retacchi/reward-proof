import { decodeDatum, type CampaignDatum } from "reward-proof-off-chain";

import type { CampaignChoice } from "./client.js";
import type { PreprodDeployment } from "./deployment.js";
import { shorten } from "./format.js";
import type { PendingDeploy } from "./pending-deploy.js";

export type AddressUtxoRow = {
  tx_hash: string;
  output_index: number;
  amount: { unit: string; quantity: string }[];
  inline_datum?: string | null;
};

export type DiscoveredCampaign = {
  campaignId: string;
  datum: CampaignDatum;
  txHash: string;
  outputIndex: number;
};

const MAX_DISCOVERY_PAGES = 5;

function phaseTag(datum: CampaignDatum): string {
  if (datum.phase.kind === "funded") return "Funded";
  if (datum.phase.kind === "vetoed") return "Vetoed";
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
      datum,
      txHash: row.tx_hash,
      outputIndex: row.output_index,
    });
  }

  return found;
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

  // Add every valid campaign discovered directly from chain that is not already in the seed file.
  for (const item of discovered) {
    const key = item.campaignId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pendingMatch = pendingById.get(key);
    const label =
      seedLabels.get(key) ??
      pendingMatch?.label ??
      `On-chain · ${phaseTag(item.datum)} (${shorten(item.campaignId, 8, 0)})`;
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
