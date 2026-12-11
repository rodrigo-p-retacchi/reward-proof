import { BlockfrostProvider, BrowserWallet, deserializeAddress, type BuiltTx, type UTxO } from "@meshsdk/core";
import {
  attribute,
  bitmapIsSet,
  CampaignContract,
  decodeDatum,
  fetchLpEvents,
  claimable,
  NO_STAKE,
  rewardUnit,
  settingsRefFor,
  treeFor,
  type CampaignDatum,
  type RewardLeaf,
} from "reward-proof-off-chain";
import type { ActivityRow, Campaign, CampaignClient, ClaimEvidence, Overview, Reward } from "./client.js";
import { checkClaim, type ChainBlock, type ChainTx } from "./claim-check.js";
import { describeStep, rewardRows } from "./overview.js";
import { loadDeployment, type AttributionManifest, type PreprodDeployment } from "./deployment.js";

const NETWORK = "preprod";
const PREPROD_NETWORK_ID = 0;
const TX_TTL_MS = 600_000;

export type ChainClientOptions = {
  blockfrostUrl?: string;
  loadDeployment?: () => Promise<PreprodDeployment>;
};

type Identity = { pkh: string; skh: string };

type Session = { deployment: PreprodDeployment; contract: CampaignContract; identity: Identity };

export function toCampaign(campaignId: string, datum: CampaignDatum, utxo: UTxO): Campaign {
  const proposed = datum.phase.kind === "proposed" ? datum.phase : null;
  return {
    id: campaignId,
    sponsor: datum.sponsor.hash,
    phase: datum.phase.kind,
    rewardUnit: rewardUnit(datum),
    balance: claimable(datum, utxo),
    root: proposed ? proposed.root : null,
    disputeEnd: proposed ? proposed.disputeEnd : null,
    claimDeadline: datum.claimDeadline,
    vetoes: datum.vetoes,
    maxVetoes: datum.maxVetoes,
  };
}

export type ResolvedAttribution = AttributionManifest & { events: NonNullable<AttributionManifest["events"]> };

export async function resolveAttribution(
  manifest: AttributionManifest,
  fetcher: Parameters<typeof fetchLpEvents>[0],
): Promise<ResolvedAttribution> {
  if (manifest.events !== undefined) return { ...manifest, events: manifest.events };
  return { ...manifest, events: await fetchLpEvents(fetcher, manifest.lpUnit) };
}

export function attributedLeaves(manifest: ResolvedAttribution): RewardLeaf[] {
  const { events, budget, fromSlot, toSlot } = manifest;
  return attribute(events, { budget, fromSlot, toSlot });
}

export function leafOf(leaves: RewardLeaf[], identity: Identity): RewardLeaf | undefined {
  return leaves.find((leaf) => leaf.pkh === identity.pkh && leaf.skh === identity.skh);
}

export function recomputeRoot(
  manifest: ResolvedAttribution,
  datum: CampaignDatum,
): { published: string; recomputed: string; matches: boolean } {
  if (datum.phase.kind !== "proposed") throw new Error("No root has been published for this campaign.");
  const leaves = attributedLeaves(manifest);
  if (leaves.length === 0) throw new Error("The attribution manifest produces no rewards.");
  const recomputed = treeFor(leaves).root;
  const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n);
  return {
    published: datum.phase.root,
    recomputed,
    matches: recomputed === datum.phase.root && total === datum.phase.totalAmount,
  };
}

export class ChainCampaignClient implements CampaignClient {
  private readonly provider: BlockfrostProvider;
  private readonly load: () => Promise<PreprodDeployment>;
  private session: Session | null = null;
  private attribution: Promise<ResolvedAttribution> | null = null;
  private viewer: Promise<{ deployment: PreprodDeployment; contract: CampaignContract }> | null = null;

  constructor(options: ChainClientOptions = {}) {
    this.provider = new BlockfrostProvider(options.blockfrostUrl ?? `${location.origin}/blockfrost`);
    this.load = options.loadDeployment ?? (() => loadDeployment());
  }

  async connect(walletId: string): Promise<string> {
    const wallet = await BrowserWallet.enable(walletId);
    if ((await wallet.getNetworkId()) !== PREPROD_NETWORK_ID) {
      throw new Error("The wallet is not on a test network. Switch it to preprod and connect again.");
    }
    const address = await wallet.getChangeAddress();
    const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
    if (!pubKeyHash) throw new Error("The wallet address has no payment key.");
    const deployment = await this.load();
    const contract = new CampaignContract({
      provider: this.provider,
      network: NETWORK,
      wallet,
      settings: settingsRefFor(deployment.settings, PREPROD_NETWORK_ID),
      ttlMs: TX_TTL_MS,
    });
    this.attribution = null;
    this.session = { deployment, contract, identity: { pkh: pubKeyHash, skh: stakeCredentialHash || NO_STAKE } };
    return address;
  }

  onProgress?: (message: string) => void;

  disconnect(): void {
    this.session = null;
  }

  async getCampaign(): Promise<Campaign> {
    const { deployment, utxo, datum } = await this.read();
    return toCampaign(deployment.campaignId, datum, utxo);
  }

  async getOverview(): Promise<Overview> {
    const { deployment, contract, utxo, datum } = await this.read();
    const attribution = await this.resolved(deployment);
    const leaves = attributedLeaves(attribution);
    const operator = datum.operator;
    return {
      campaign: toCampaign(deployment.campaignId, datum, utxo),
      operator: {
        kind: operator.kind,
        hash: operator.hash,
        threshold: operator.kind === "script" ? (deployment.quorum?.threshold ?? null) : null,
        signers: operator.kind === "script" ? (deployment.quorum?.signers.length ?? null) : null,
      },
      total: datum.phase.kind === "proposed" ? datum.phase.totalAmount : null,
      rewards: rewardRows(leaves, datum, PREPROD_NETWORK_ID),
      activity: await this.activity(contract, deployment.campaignId).catch(() => []),
      contractAddress: contract.scripts.address,
      attribution: {
        lpUnit: attribution.lpUnit,
        events: attribution.events.length,
        fromSlot: attribution.fromSlot,
        toSlot: attribution.toSlot,
      },
    };
  }

  async getMyReward(): Promise<Reward> {
    const { deployment, identity, datum } = await this.current();
    const leaf = leafOf(attributedLeaves(await this.resolved(deployment)), identity);
    if (!leaf) return null;
    const claimed = datum.phase.kind === "proposed" && bitmapIsSet(datum.claimed, leaf.index);
    return { index: leaf.index, amount: leaf.amount, claimed };
  }

  async verifyRoot(): Promise<{ published: string; recomputed: string; matches: boolean }> {
    const { deployment, datum } = await this.read();
    return recomputeRoot(await this.resolved(deployment), datum);
  }

  async verifyClaim(txHash: string): Promise<ClaimEvidence> {
    const hash = txHash.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("A transaction hash has 64 hexadecimal characters.");
    const { deployment, contract, datum } = await this.read();
    const attribution = await this.resolved(deployment);
    const [tx, info, latest]: [ChainTx, { block: string; block_height: number | null; block_time: number }, { height: number }] =
      await Promise.all([
        this.provider.get(`txs/${hash}/utxos`),
        this.provider.get(`txs/${hash}`),
        this.provider.get("blocks/latest"),
      ]);
    const block: ChainBlock = { hash: info.block, height: info.block_height ?? 0, time: info.block_time * 1000, latestHeight: latest.height };
    return checkClaim(hash, tx, block, {
      campaignId: deployment.campaignId,
      campaignAddress: contract.scripts.address,
      campaignPolicy: contract.scripts.policyId,
      receiptPolicy: contract.scripts.receiptPolicyId,
      rows: rewardRows(attributedLeaves(attribution), datum, PREPROD_NETWORK_ID),
    });
  }

  async claim(): Promise<string> {
    this.onProgress?.("Preparing the claim and its proof…");
    const { deployment, contract, identity, utxo, datum } = await this.current();
    if (datum.phase.kind !== "proposed") throw new Error("No root has been published for this campaign.");
    const leaves = attributedLeaves(await this.resolved(deployment));
    const leaf = leafOf(leaves, identity);
    if (!leaf) throw new Error("This wallet has no reward in this campaign.");
    const tree = treeFor(leaves);
    if (tree.root !== datum.phase.root) {
      throw new Error("The attribution manifest does not reproduce the published root, so no valid proof exists.");
    }
    return this.submit(await contract.claim(utxo, leaf, tree.proofFor(leaf.index)));
  }

  async veto(): Promise<string> {
    this.onProgress?.("Preparing the veto…");
    const { contract, utxo } = await this.current();
    return this.submit(await contract.veto(utxo));
  }

  async refund(): Promise<string> {
    this.onProgress?.("Preparing the refund…");
    const { contract, utxo } = await this.current();
    return this.submit(await contract.refund(utxo));
  }

  private async read(): Promise<{
    deployment: PreprodDeployment;
    contract: CampaignContract;
    utxo: UTxO;
    datum: CampaignDatum;
  }> {
    const base = this.session ?? (await this.reader());
    const found = await base.contract.fetchCampaign(base.deployment.campaignId);
    if (!found) throw new Error(`Campaign ${base.deployment.campaignId} was not found on preprod.`);
    return { deployment: base.deployment, contract: base.contract, ...found };
  }

  private reader(): Promise<{ deployment: PreprodDeployment; contract: CampaignContract }> {
    this.viewer ??= this.load().then((deployment) => ({
      deployment,
      contract: new CampaignContract({
        provider: this.provider,
        network: NETWORK,
        settings: settingsRefFor(deployment.settings, PREPROD_NETWORK_ID),
      }),
    }));
    return this.viewer;
  }

  private async activity(contract: CampaignContract, campaignId: string): Promise<ActivityRow[]> {
    const unit = contract.scripts.policyId + campaignId;
    const txs: { tx_hash: string; block_time: number }[] = await this.provider.get(
      `assets/${unit}/transactions?order=asc&count=100`,
    );
    const rows: ActivityRow[] = [];
    let previous: CampaignDatum | null = null;
    for (const tx of txs) {
      const utxos = await this.provider.get(`txs/${tx.tx_hash}/utxos`);
      const output = (utxos.outputs as { address: string; inline_datum?: string | null }[]).find(
        (o) => o.address === contract.scripts.address && o.inline_datum,
      );
      const next = output ? decodeDatum(output.inline_datum!) : null;
      rows.push({ txHash: tx.tx_hash, time: tx.block_time * 1000, label: describeStep(previous, next) });
      previous = next;
    }
    return rows;
  }

  private resolved(deployment: PreprodDeployment): Promise<ResolvedAttribution> {
    this.attribution ??= resolveAttribution(deployment.attribution, this.provider);
    return this.attribution;
  }

  private async current(): Promise<Session & { utxo: UTxO; datum: CampaignDatum }> {
    const session = this.session;
    if (!session) throw new Error("Connect a wallet first.");
    const found = await session.contract.fetchCampaign(session.deployment.campaignId);
    if (!found) throw new Error(`Campaign ${session.deployment.campaignId} was not found on preprod.`);
    return { ...session, ...found };
  }

  private async submit(built: BuiltTx): Promise<string> {
    this.onProgress?.("Waiting for your wallet to approve the transaction…");
    await built.sign();
    this.onProgress?.("Submitting the transaction to the network…");
    await built.submit();
    return built.txHash;
  }
}
