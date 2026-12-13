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

/** Test deploys left half-way on preprod. They stay on chain; the selector just does not list them. */
export const HIDDEN_CAMPAIGNS: ReadonlySet<string> = new Set([
  "d4bd16efca44e9db9cd2b07b75ab164ed725cfae1c5b95f759e1218fe88f1bfe",
  "574ea83592ecf3d7e5165521b43728dfd66089347afaafd64c30389fb405b68c",
  "e78d073b8d23b7adb507a3a5b1ae472b1097c4dbae3c3695585554880f67adc5",
  // Created from the web before its split could be recomputed by other browsers; their claims fail.
  "197c380c00c8013acb705ec85325bc811f76bdf6a5e0802500a479d1b6e8d596",
  "83ae5902eb4b3f9952ac00ea46dfed048b26be7f89c86661494feff4bca4e8e6",
  "2f1fc0ad2d4b47d557bfa36231cfbb4f8f1f3d1958854cf2fe0ac9b3d6458c77",
  // Test runs of the web flows on preprod.
  "f17798c15ade75c86fa29a268cd007e690748faa3b83d04771cb31c254af2493",
  "97942717e7c4e6ddf71508cc8eecc49a4481f79fd41fad8e0eb78b679bd81171",
  "2502c8f5124f5cc828a6dd21a4cfdce8a9f876e5e0bff57639e65fdb67d4ed27",
  "02037888e397ed98a915acc54b16be589fca7162873e89a36e605b4e6afe320e",
]);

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

  // Every campaign found on chain is listed for everyone, except the few stray test deploys in HIDDEN_CAMPAIGNS.
  // A link that opens one of those directly still lists it.
  const mineLabels = new Map((visible.mine ?? []).map((entry) => [entry.campaignId.toLowerCase(), entry.label]));
  const selected = visible.selected?.trim().toLowerCase() || null;
  for (const item of discovered) {
    const key = item.campaignId.toLowerCase();
    if (seen.has(key)) continue;
    if (HIDDEN_CAMPAIGNS.has(key) && key !== selected) continue;
    seen.add(key);
    const pendingMatch = pendingById.get(key);
    const label =
      seedLabels.get(key) ??
      (mineLabels.get(key)?.trim() || undefined) ??
      pendingMatch?.label ??
      `${item.sharded ? `${item.shardCount ?? 16}-shard campaign` : "Campaign"} (${shorten(item.campaignId, 8, 0)})`;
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
