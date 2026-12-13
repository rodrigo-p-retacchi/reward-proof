import { BlockfrostProvider, type BrowserWallet, deserializeAddress, type BuiltTx, type UTxO } from "@meshsdk/core";
import {
  attribute,
  attributeBreakdown,
  bitmapIsSet,
  CampaignContract,
  chainTime,
  decodeDatum,
  fetchLpEvents,
  claimable,
  NO_STAKE,
  rewardUnit,
  settingsRefFor,
  treeFor,
  type CampaignDatum,
  type RewardLeaf,
  quorumScript,
  submitOnce,
} from "reward-proof-off-chain";
import type { ActivityRow, BreakdownRow, Campaign, CampaignClient, ClaimEvidence, CreateCampaignInput, CreateCampaignResult, Operator, Overview, Reward, RootCheck, TxStage } from "./client.js";
import { waitForClaim } from "./confirmation.js";
import { checkClaim, type ChainBlock, type ChainTx } from "./claim-check.js";
import { validateDeployParties } from "./deploy-review.js";
import { discoverCampaignsFromChain, mergeCampaignChoices, type DiscoveredCampaign } from "./discovery.js";
import { buildDeployCommand, loadPendingDeploys, pruneIndexedDeploys, savePendingDeploy, type PendingDeploy } from "./pending-deploy.js";
import { addressOf, describeStep, rewardRows } from "./overview.js";
import { loadDeployment, selectCampaignEntry, type AttributionManifest, type PreprodDeployment, type QuorumInfo } from "./deployment.js";
import { witnessSignersFromTxCbor } from "./tx-signers.js";
import { walletDisplayName } from "./wallet.js";

const NETWORK = "preprod";
const PREPROD_NETWORK_ID = 0;
const TX_TTL_MS = 600_000;
export const WALLET_ENABLE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export type ChainClientOptions = {
  blockfrostUrl?: string;
  loadDeployment?: () => Promise<PreprodDeployment>;
  enableWallet?: (walletId: string) => Promise<BrowserWallet>;
  enableTimeoutMs?: number;
};

type Identity = { pkh: string; skh: string };

type Session = { wallet: BrowserWallet; deployment: PreprodDeployment; contract: CampaignContract; identity: Identity };

type ActivityStep = { next: CampaignDatum | null };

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
  const { version } = attributionOptions(manifest);
  return {
    ...manifest,
    events: await fetchLpEvents(fetcher, manifest.lpUnit, {
      includeTransfers: manifest.includeTransfers ?? true,
      fromSlot: version === 2 ? 0 : manifest.fromSlot,
      toSlot: manifest.toSlot,
    }),
  };
}

function attributionOptions(manifest: AttributionManifest) {
  return {
    budget: manifest.budget,
    fromSlot: manifest.fromSlot,
    toSlot: manifest.toSlot,
    version: manifest.attributionVersion ?? 1,
    ...(manifest.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: manifest.minRewardPerLeaf }),
  };
}

export function attributedLeaves(manifest: ResolvedAttribution): RewardLeaf[] {
  return attribute(manifest.events, attributionOptions(manifest));
}

export function latestPublication(rows: ActivityRow[], tip: string, root: string | null) {
  if (!root || rows.at(-1)?.txHash !== tip) return undefined;
  const latest = [...rows].reverse().find(row => row.label === "Root published");
  return latest?.root === root ? latest : undefined;
}

export function operatorView(operator: CampaignDatum["operator"], quorum: QuorumInfo | undefined, network: "preprod" | "preview" | "mainnet" = NETWORK): Operator {
  const unknown: Operator = { kind: operator.kind, hash: operator.hash, threshold: null, signers: null };
  if (operator.kind !== "script" || quorum === undefined) return unknown;
  try {
    const script = quorumScript({ signers: quorum.signers, threshold: quorum.threshold }, network);
    if (script.scriptHash !== operator.hash) return unknown;
  } catch {
    return unknown;
  }
  return { ...unknown, threshold: quorum.threshold, signers: quorum.signers.length, quorumSigners: [...quorum.signers] };
}

export function breakdownRows(manifest: ResolvedAttribution, networkId = PREPROD_NETWORK_ID): BreakdownRow[] {
  return attributeBreakdown(manifest.events, attributionOptions(manifest)).map((entry) => ({
    address: addressOf(entry, networkId),
    pkh: entry.pkh,
    skh: entry.skh,
    minted: entry.minted,
    burned: entry.burned,
    transferredOut: entry.transferredOut,
    transferredIn: entry.transferredIn,
    net: entry.net,
    amount: entry.amount,
    eligible: entry.eligible,
    ...(entry.folded ? { folded: true } : {}),
    ...(entry.weight === undefined ? {} : { weight: entry.weight }),
    ...(entry.slotsHeld === undefined ? {} : { slotsHeld: entry.slotsHeld }),
  }));
}

export function leafOf(leaves: RewardLeaf[], identity: Identity): RewardLeaf | undefined {
  return leaves.find((leaf) => leaf.pkh === identity.pkh && leaf.skh === identity.skh);
}

export function recomputeRoot(
  manifest: ResolvedAttribution,
  datum: CampaignDatum,
): Required<RootCheck> {
  if (datum.phase.kind !== "proposed") throw new Error("No root has been published for this campaign.");
  const leaves = attributedLeaves(manifest);
  if (leaves.length === 0) throw new Error("The attribution manifest produces no rewards.");
  const recomputed = treeFor(leaves).root;
  const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n);
  return {
    published: datum.phase.root,
    recomputed,
    leaves: leaves.length,
    publishedLeaves: datum.phase.totalLeaves,
    publishedTotal: datum.phase.totalAmount,
    computedTotal: total,
    matches: recomputed === datum.phase.root && total === datum.phase.totalAmount && leaves.length === datum.phase.totalLeaves,
    breakdown: breakdownRows(manifest),
  };
}

export function cachedTransactionReads(fetcher: Pick<BlockfrostProvider, "get">): Pick<BlockfrostProvider, "get"> {
  const reads = new Map<string, Promise<any>>();
  return { get(path: string) {
    if (!/^txs\/[0-9a-f]{64}\/(utxos|cbor)$/.test(path)) return fetcher.get(path);
    let pending = reads.get(path);
    if (!pending) {
      pending = fetcher.get(path).catch((error: unknown) => { reads.delete(path); throw error; });
      reads.set(path, pending);
    }
    return pending;
  } };
}

export class ChainCampaignClient implements CampaignClient {
  private readonly provider: BlockfrostProvider;
  private readonly reads: Pick<BlockfrostProvider, "get">;
  private readonly load: () => Promise<PreprodDeployment>;
  private readonly enableWallet: (walletId: string) => Promise<BrowserWallet>;
  private readonly enableTimeoutMs: number;
  private session: Session | null = null;
  private selectedCampaignId: string | null = null;
  private readonly attributions = new Map<string, Promise<ResolvedAttribution>>();
  private viewer: Promise<{ deployment: PreprodDeployment; contract: CampaignContract }> | null = null;
  private manifest: Promise<PreprodDeployment> | null = null;
  private discovered: Promise<DiscoveredCampaign[]> | null = null;
  private readonly steps = new Map<string, ActivityStep>();
  private readonly approvers = new Map<string, string[]>();
  private readonly histories = new Map<string, { ref: string; rows: ActivityRow[] }>();

  constructor(options: ChainClientOptions = {}) {
    this.provider = new BlockfrostProvider(options.blockfrostUrl ?? `${location.origin}/blockfrost`);
    this.reads = cachedTransactionReads(this.provider);
    this.load = options.loadDeployment ?? (() => loadDeployment());
    this.enableWallet = options.enableWallet ?? (async (id) => (await import("./enable-wallet.js")).enableWallet(id));
    this.enableTimeoutMs = options.enableTimeoutMs ?? WALLET_ENABLE_TIMEOUT_MS;
  }

  async connect(walletId: string): Promise<string> {
    const name = walletDisplayName(walletId);
    const wallet = await withTimeout(
      this.enableWallet(walletId),
      this.enableTimeoutMs,
      `${name} did not respond. Open ${name}, unlock it and try again.`,
    );
    if ((await wallet.getNetworkId()) !== PREPROD_NETWORK_ID) {
      throw new Error("The wallet is not on a test network. Switch it to preprod and connect again.");
    }
    const address = await wallet.getChangeAddress();
    const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
    if (!pubKeyHash) throw new Error("The wallet address has no payment key.");
    const deployment = selectCampaignEntry(await this.deployment(), this.selectedCampaignId);
    const contract = new CampaignContract({
      provider: this.provider,
      network: NETWORK,
      wallet,
      settings: settingsRefFor(deployment.settings, PREPROD_NETWORK_ID),
      ttlMs: TX_TTL_MS,
    });
    this.session = { wallet, deployment, contract, identity: { pkh: pubKeyHash, skh: stakeCredentialHash || NO_STAKE } };
    return address;
  }

  onProgress?: (message: string) => void;
  onStage?: (stage: TxStage, detail?: string) => void;

  disconnect(): void {
    this.session = null;
  }

  selectCampaign(campaignId: string): void {
    if (this.selectedCampaignId === campaignId) return;
    this.selectedCampaignId = campaignId;
    if (this.session) {
      this.session = {
        ...this.session,
        deployment: selectCampaignEntry(this.session.deployment, campaignId),
      };
    }
  }

  async getCampaign(): Promise<Campaign> {
    const { deployment, utxo, datum } = await this.read();
    return toCampaign(deployment.campaignId, datum, utxo);
  }

  private async campaignOutput(contract: CampaignContract, id: string) {
    const address = contract.scripts.address;
    const unit = contract.scripts.policyId + id;
    const [row] = await this.provider.get(`addresses/${address}/utxos/${unit}?page=1&count=1`);
    if (!row?.inline_datum) return undefined;
    const utxo: UTxO = {
      input: { txHash: row.tx_hash, outputIndex: row.output_index },
      output: { address, amount: row.amount, plutusData: row.inline_datum },
    };
    return { utxo, datum: decodeDatum(row.inline_datum) };
  }

  async loadSeedDeployment(): Promise<PreprodDeployment> {
    return this.deployment();
  }

  private discoveredCampaigns(contract: CampaignContract, force = false): Promise<DiscoveredCampaign[]> {
    if (force) this.discovered = null;
    this.discovered ??= discoverCampaignsFromChain(
      this.provider,
      contract.scripts.address,
      contract.scripts.policyId,
    ).catch(() => {
      this.discovered = null;
      return [];
    });
    return this.discovered;
  }

  private resolveTarget(baseDeployment: PreprodDeployment, pending: PendingDeploy[]): {
    campaignId: string;
    deployment: PreprodDeployment;
    hasAttribution: boolean;
  } {
    const requested = this.selectedCampaignId?.trim() || null;
    if (!requested) {
      return { campaignId: baseDeployment.campaignId, deployment: baseDeployment, hasAttribution: true };
    }
    const seedMatch = selectCampaignEntry(baseDeployment, requested);
    if (seedMatch.campaignId.toLowerCase() === requested.toLowerCase()) {
      return { campaignId: seedMatch.campaignId, deployment: seedMatch, hasAttribution: true };
    }
    const pendingMatch = pending.find((p) => p.campaignId.toLowerCase() === requested.toLowerCase());
    if (pendingMatch) {
      return {
        campaignId: pendingMatch.campaignId,
        deployment: {
          ...baseDeployment,
          campaignId: pendingMatch.campaignId,
          attribution: {
            lpUnit: pendingMatch.lpUnit,
            fromSlot: pendingMatch.fromSlot,
            toSlot: pendingMatch.toSlot,
            budget: BigInt(pendingMatch.budget),
            attributionVersion: pendingMatch.attributionVersion,
            ...(pendingMatch.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: BigInt(pendingMatch.minRewardPerLeaf) }),
          },
          ...(pendingMatch.quorum ? { quorum: pendingMatch.quorum } : {}),
        },
        hasAttribution: true,
      };
    }
    if (/^[0-9a-f]{64}$/i.test(requested)) {
      return {
        campaignId: requested.toLowerCase(),
        deployment: { ...baseDeployment, campaignId: requested.toLowerCase() },
        hasAttribution: false,
      };
    }
    return { campaignId: baseDeployment.campaignId, deployment: baseDeployment, hasAttribution: true };
  }

  async getOverview(onCampaign?: (campaign: Campaign) => void): Promise<Overview> {
    const base = this.session ?? (await this.reader());
    const pendingBefore = loadPendingDeploys();
    const { campaignId, deployment, hasAttribution } = this.resolveTarget(base.deployment, pendingBefore);
    const currentOutput = this.campaignOutput(base.contract, campaignId).then((found) => {
      if (found) onCampaign?.(toCampaign(campaignId, found.datum, found.utxo));
      return found;
    });
    const discoveryPromise = this.discoveredCampaigns(base.contract, pendingBefore.length > 0);
    const cachedHistory = this.histories.get(campaignId);
    let found: { utxo: UTxO; datum: CampaignDatum } | undefined;
    let attribution: ResolvedAttribution | null;
    let activity: ActivityRow[];
    let discovered: DiscoveredCampaign[];
    let historyStatus: Overview["historyStatus"] = "complete";
    const unavailable = () => {
      historyStatus = "unavailable";
      return { rows: [], complete: false };
    };
    const attributionPromise = hasAttribution ? this.resolved(deployment) : Promise.resolve(null);
    if (cachedHistory) {
      [found, attribution, discovered] = await Promise.all([
        currentOutput,
        attributionPromise,
        discoveryPromise,
      ]);
      const remainingPending = pruneIndexedDeploys(new Set(discovered.map((c) => c.campaignId)));
      if (!found) {
        const pendingMatch = remainingPending.find((p) => p.campaignId.toLowerCase() === campaignId.toLowerCase());
        if (pendingMatch) {
          throw new Error(`Waiting for confirmation… Transaction ${pendingMatch.txHash} is not indexed on preprod yet.`);
        }
        throw new Error(`Campaign ${campaignId} was not found on preprod.`);
      }
      const ref = `${found.utxo.input.txHash}#${found.utxo.input.outputIndex}`;
      if (cachedHistory.ref === ref) activity = cachedHistory.rows;
      else {
        const result = await this.activity(base.contract, campaignId, found.utxo, deployment.quorum?.signers).catch(unavailable);
        activity = result.rows;
        if (!result.complete && activity.length) historyStatus = "partial";
      }
    } else {
      let fetched: { rows: ActivityRow[]; complete: boolean };
      [found, attribution, fetched, discovered] = await Promise.all([
        currentOutput,
        attributionPromise,
        this.activity(base.contract, campaignId, undefined, deployment.quorum?.signers).catch(unavailable),
        discoveryPromise,
      ]);
      const remainingPending = pruneIndexedDeploys(new Set(discovered.map((c) => c.campaignId)));
      if (!found) {
        const pendingMatch = remainingPending.find((p) => p.campaignId.toLowerCase() === campaignId.toLowerCase());
        if (pendingMatch) {
          throw new Error(`Waiting for confirmation… Transaction ${pendingMatch.txHash} is not indexed on preprod yet.`);
        }
        throw new Error(`Campaign ${campaignId} was not found on preprod.`);
      }
      activity = fetched.rows;
      if (activity.length && (!fetched.complete || activity.at(-1)?.txHash !== found.utxo.input.txHash)) historyStatus = "partial";
      const ref = `${found.utxo.input.txHash}#${found.utxo.input.outputIndex}`;
      if (fetched.complete && activity.length > 0 && activity[activity.length - 1]!.txHash === found.utxo.input.txHash) {
        this.histories.set(campaignId, { ref, rows: activity });
      }
    }
    const remainingPending = pruneIndexedDeploys(new Set(discovered.map((c) => c.campaignId)));
    const { utxo, datum } = found;
    const operator = operatorView(datum.operator, deployment.quorum);
    const leaves = attribution ? attributedLeaves(attribution) : [];
    const breakdown = attribution ? breakdownRows(attribution, PREPROD_NETWORK_ID) : [];
    const version = attribution?.attributionVersion ?? 1;
    const byKey = new Map(breakdown.map((row) => [`${row.pkh}:${row.skh}`, row]));
    const rewards = rewardRows(leaves, datum, PREPROD_NETWORK_ID).map((row) => {
      const meta = byKey.get(`${row.pkh}:${row.skh}`);
      return meta && meta.weight !== undefined
        ? { ...row, weight: meta.weight, ...(meta.slotsHeld === undefined ? {} : { slotsHeld: meta.slotsHeld }) }
        : row;
    });
    const allowedSigners = operator.quorumSigners ? new Set(operator.quorumSigners) : null;
    const cleanActivity: ActivityRow[] = allowedSigners
      ? activity.map((row) =>
          row.signers ? { ...row, signers: row.signers.filter((s) => allowedSigners.has(s)) } : row,
        )
      : activity.map(({ signers: _s, ...row }) => row);
    const latestPublish = latestPublication(cleanActivity, utxo.input.txHash, datum.phase.kind === "proposed" ? datum.phase.root : null);
    const campaigns = mergeCampaignChoices(base.deployment, discovered, remainingPending);
    return {
      campaign: toCampaign(campaignId, datum, utxo),
      operator: latestPublish ? { ...operator, publishTx: latestPublish.txHash, ...(latestPublish.signers ? { approvedBy: latestPublish.signers } : {}) } : operator,
      total: datum.phase.kind === "proposed" ? datum.phase.totalAmount : null,
      rewards,
      historyStatus,
      activity: cleanActivity,
      outputRef: `${utxo.input.txHash}#${utxo.input.outputIndex}`,
      campaignUnit: base.contract.scripts.policyId + campaignId,
      contractAddress: base.contract.scripts.address,
      attribution: attribution
        ? {
            lpUnit: attribution.lpUnit,
            events: attribution.events.length,
            eventHashes: attribution.events.map((event) => event.txHash),
            includeTransfers: attribution.includeTransfers ?? true,
            fromSlot: attribution.fromSlot,
            toSlot: attribution.toSlot,
            version,
            ...(attribution.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: attribution.minRewardPerLeaf }),
            foldedCount: breakdown.filter((row) => row.folded).length,
            breakdown,
          }
        : null,
      ...(campaigns.length > 1 ? { campaigns } : {}),
      ...(remainingPending.length > 0 ? { pendingDeploys: remainingPending } : {}),
    };
  }

  async createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
    const session = this.session;
    if (!session) throw new Error("Connect a preprod wallet first.");
    const check = validateDeployParties({
      sponsorKey: session.identity.pkh,
      operatorMode: input.operatorMode,
      operatorKey: input.operatorKey ?? "",
      quorumSigners: input.quorum?.signers ?? [],
      quorumThreshold: input.quorum?.threshold ?? 0,
      budgetLovelace: input.budget,
      disputeSec: input.disputeSec,
      durationSec: input.durationSec,
      maxVetoes: input.maxVetoes,
      attributionVersion: input.attributionVersion,
      minRewardPerLeaf: input.minRewardPerLeaf,
    });
    if (!check.canSign) {
      throw new Error(check.errors[0] ?? "Invalid campaign parameters.");
    }
    this.onStage?.("reading");
    this.onProgress?.("Reading chain time and Settings UTxO…");
    const now = await chainTime(this.provider);
    const operator: CampaignDatum["operator"] =
      input.operatorMode === "quorum"
        ? quorumScript(input.quorum!, NETWORK).credential
        : { kind: "key", hash: input.operatorKey!.trim().toLowerCase() };
    const { built, campaignId } = await session.contract.create({
      budget: input.budget,
      reserve: 12_000_000n,
      disputeWindow: input.disputeSec * 1000,
      minClaimWindow: 3_600_000,
      claimDeadline: now + input.durationSec * 1000,
      maxVetoes: input.maxVetoes,
      operator,
    });
    const txHash = await this.submit(built);
    const tipSlot = await this.provider
      .get("blocks/latest")
      .then((b: { slot?: number }) => Number(b.slot ?? session.deployment.attribution.toSlot))
      .catch(() => session.deployment.attribution.toSlot);
    const command = buildDeployCommand({
      attributionVersion: input.attributionVersion,
      budget: input.budget,
      disputeSec: input.disputeSec,
      durationSec: input.durationSec,
      maxVetoes: input.maxVetoes,
      minRewardPerLeaf: input.minRewardPerLeaf,
      label: input.label,
      useQuorum: input.operatorMode === "quorum",
      lpUnit: session.deployment.attribution.lpUnit,
      fromSlot: 0,
      toSlot: tipSlot,
    });
    const pending: PendingDeploy = {
      campaignId,
      txHash,
      label: input.label,
      budget: input.budget.toString(),
      disputeSec: input.disputeSec,
      durationSec: input.durationSec,
      maxVetoes: input.maxVetoes,
      attributionVersion: input.attributionVersion,
      minRewardPerLeaf: input.minRewardPerLeaf.toString(),
      lpUnit: session.deployment.attribution.lpUnit,
      fromSlot: 0,
      toSlot: tipSlot,
      ...(input.quorum ? { quorum: input.quorum } : {}),
      command,
      createdAt: Date.now(),
    };
    savePendingDeploy(pending);
    this.discovered = null;
    return { campaignId, txHash, command, pending };
  }

  async getMyReward(): Promise<Reward> {
    const { deployment, identity, datum } = await this.current();
    const leaf = leafOf(attributedLeaves(await this.resolved(deployment)), identity);
    if (!leaf) return null;
    const claimed = datum.phase.kind === "proposed" && bitmapIsSet(datum.claimed, leaf.index);
    return { index: leaf.index, amount: leaf.amount, claimed };
  }

  async verifyRoot(): Promise<RootCheck> {
    const { deployment, datum } = await this.read();
    return recomputeRoot(await this.resolved(deployment), datum);
  }

  async verifyClaim(txHash: string): Promise<ClaimEvidence> {
    const hash = txHash.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("A transaction hash has 64 hexadecimal characters.");
    const base = this.session ?? await this.reader();
    const deployment = selectCampaignEntry(base.deployment, this.selectedCampaignId);
    const contract = base.contract;
    const [attribution, tx, info, latest]: [ResolvedAttribution, ChainTx, { block: string; block_height: number | null; block_time: number }, { height: number }] =
      await Promise.all([
        this.resolved(deployment),
        this.reads.get(`txs/${hash}/utxos`),
        this.provider.get(`txs/${hash}`),
        this.provider.get("blocks/latest"),
      ]);
    const block: ChainBlock = { hash: info.block, height: info.block_height ?? 0, time: info.block_time * 1000, latestHeight: latest.height };
    return checkClaim(hash, tx, block, {
      campaignId: deployment.campaignId,
      campaignAddress: contract.scripts.address,
      campaignPolicy: contract.scripts.policyId,
      receiptPolicy: contract.scripts.receiptPolicyId,
      rows: attributedLeaves(attribution).map(leaf => ({ ...leaf, address: addressOf(leaf, PREPROD_NETWORK_ID), claimed: false })),
    });
  }

  async publishRoot(walletIds: string[]): Promise<string> {
    this.onStage?.("reading");
    this.onProgress?.("Reading campaign state and LP history…");
    const { contract, identity, deployment, datum, utxo, wallet } = await this.current();
    if (datum.phase.kind === "proposed") throw new Error("A root is already published.");
    const leaves = attributedLeaves(await this.resolved(deployment));
    if (!leaves.length) throw new Error("There are no eligible leaves to publish.");
    const witnesses = [wallet];
    let approval;
    if (datum.operator.kind === "script") {
      const terms = deployment.quorum;
      const verified = operatorView(datum.operator, terms).quorumSigners;
      if (!terms || !verified) throw new Error("Deployment quorum does not match the campaign operator.");
      const allowedSigners = new Set(verified.map((s) => s.toLowerCase()));
      if (!allowedSigners.has(identity.pkh.toLowerCase())) {
        throw new Error("Connect a wallet that belongs to the campaign quorum.");
      }
      const keys = [identity.pkh];
      for (const id of new Set(walletIds)) {
        const signer = await withTimeout(this.enableWallet(id), this.enableTimeoutMs, `${walletDisplayName(id)} did not respond.`);
        if ((await signer.getNetworkId()) !== PREPROD_NETWORK_ID) throw new Error("A cosigner is on the wrong network.");
        const key = deserializeAddress(await signer.getChangeAddress()).pubKeyHash;
        if (!key || !allowedSigners.has(key.toLowerCase())) throw new Error(`${walletDisplayName(id)} is not in the campaign quorum.`);
        if (!keys.includes(key)) {
          keys.push(key);
          witnesses.push(signer);
        }
      }
      if (keys.length < terms.threshold) {
        throw new Error(`Select at least ${terms.threshold - 1} cosigner wallet${terms.threshold - 1 === 1 ? "" : "s"} (${keys.length}/${terms.threshold} signers ready).`);
      }
      approval = { quorum: quorumScript(terms, NETWORK), approvers: keys };
    } else if (identity.pkh !== datum.operator.hash) {
      throw new Error("Connect the campaign's operator wallet.");
    }
    const { built } = await contract.publishRoot(
      utxo,
      { root: treeFor(leaves).root, totalLeaves: leaves.length, totalAmount: leaves.reduce((n, l) => n + l.amount, 0n) },
      approval,
    );
    return this.submit(built, witnesses);
  }

  async confirmPublish(hash:string, update:(n:number, blockTime?:number)=>void) {
    await this.waitForTransaction(hash,update,false);
  }

  async confirmClaim(hash: string, update: (n: number, blockTime?: number) => void): Promise<void> {
    await this.waitForTransaction(hash,update,true);
  }

  private async waitForTransaction(hash:string,update:(n:number, blockTime?:number)=>void,claim:boolean) {
    await waitForClaim(async () => {
      const tip = await this.provider.get("blocks/latest");
      let info: {block_height:number | null};
      try {
        info = await this.provider.get(`txs/${hash}`);
      } catch (error) {
        if (/404|not found/i.test(String(error))) return {confirmations:0,claimed:false,blockTime:tip.time*1000};
        throw error;
      }
      const confirmations=info.block_height ? Math.max(0,tip.height-info.block_height+1) : 0;
      if (claim && confirmations >= 3) {
        const evidence = await this.verifyClaim(hash);
        if (!evidence.checks.every(check => check.passed || check.optional)) throw new Error("The submitted claim failed verification.");
        return {confirmations:evidence.confirmations,claimed:true,blockTime:tip.time*1000};
      }
      return { confirmations, claimed: !claim, blockTime: tip.time*1000 };
    }, update);
  }

  async claim(): Promise<string> {
    this.onStage?.("reading");
    this.onProgress?.("Preparing the claim and its proof…");
    const { deployment, contract, identity, utxo, datum } = await this.current();
    if (datum.phase.kind !== "proposed") throw new Error("No root has been published for this campaign.");
    const leaves = attributedLeaves(await this.resolved(deployment));
    const leaf = leafOf(leaves, identity);
    if (!leaf) throw new Error("This wallet has no reward in this campaign.");
    const tree = treeFor(leaves);
    if (tree.root !== datum.phase.root || leaves.length !== datum.phase.totalLeaves) {
      throw new Error("The attribution manifest does not reproduce the published root, so no valid proof exists.");
    }
    return this.submit(await contract.claim(utxo, leaf, tree.proofFor(leaf.index)));
  }

  async veto(): Promise<string> {
    this.onStage?.("reading");
    this.onProgress?.("Preparing the veto…");
    const { contract, utxo } = await this.current();
    return this.submit(await contract.veto(utxo));
  }

  async refund(): Promise<string> {
    this.onStage?.("reading");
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
    const deployment = selectCampaignEntry(base.deployment, this.selectedCampaignId);
    const found = await base.contract.fetchCampaign(deployment.campaignId);
    if (!found) throw new Error(`Campaign ${deployment.campaignId} was not found on preprod.`);
    return { deployment, contract: base.contract, ...found };
  }

  private reader(): Promise<{ deployment: PreprodDeployment; contract: CampaignContract }> {
    this.viewer ??= this.deployment()
      .then((deployment) => ({
        deployment,
        contract: new CampaignContract({
          provider: this.provider,
          network: NETWORK,
          settings: settingsRefFor(deployment.settings, PREPROD_NETWORK_ID),
        }),
      }))
      .catch((error: unknown) => {
        this.viewer = null;
        throw error;
      });
    return this.viewer;
  }

  private deployment(): Promise<PreprodDeployment> {
    this.manifest ??= this.load().catch((error: unknown) => {
      this.manifest = null;
      throw error;
    });
    return this.manifest;
  }

  private async activity(
    contract: CampaignContract,
    campaignId: string,
    utxo?: UTxO,
    quorumSigners?: string[],
  ): Promise<{ rows: ActivityRow[]; complete: boolean }> {
    const ref = utxo ? `${utxo.input.txHash}#${utxo.input.outputIndex}` : null;
    const cached = this.histories.get(campaignId);
    if (ref && cached?.ref === ref) return { rows: cached.rows, complete: true };
    const unit = contract.scripts.policyId + campaignId;
    const txs: { tx_hash: string; block_time: number }[] = [];
    let partial = false;
    for (let page = 1; page <= 10; page++) {
      const batch: { tx_hash: string; block_time: number }[] = await this.provider.get(
        `assets/${unit}/transactions?order=asc&count=100&page=${page}`,
      ).catch((error: unknown) => { if (!txs.length) throw error; partial = true; return []; });
      txs.push(...batch);
      if (batch.length < 100) break;
      if (page === 10) partial = true;
    }
    const allowed = quorumSigners ? new Set(quorumSigners) : null;
    const stepList = await Promise.all(txs.map((tx) => this.step(contract, unit, tx.tx_hash).catch(() => undefined)));
    const draft: ActivityRow[] = [];
    let previous: CampaignDatum | null = null;
    for (let i = 0; i < txs.length; i++) {
      const tx = txs[i]!;
      const step = stepList[i];
      if (!step) { partial = true; break; }
      const { next } = step;
      draft.push({ txHash: tx.tx_hash, time: tx.block_time * 1000, label: describeStep(previous, next), ...(next?.phase.kind === "proposed" ? { root: next.phase.root } : {}) });
      previous = next;
    }
    let complete = !partial && txs.length > 0 && (utxo === undefined || txs[txs.length - 1]!.tx_hash === utxo.input.txHash);
    if (partial && !draft.length) throw new Error("History unavailable");
    const rows: ActivityRow[] =
      allowed === null
        ? draft
        : await Promise.all(
            draft.map(async (row) => {
              if (row.label !== "Root published") return row;
              const required = await this.requiredSigners(row.txHash);
              if (required === null) complete = false;
              const found = required ? required.filter((s) => allowed.has(s)) : [];
              return found.length > 0 ? { ...row, signers: found } : row;
            }),
          );
    if (ref && complete) this.histories.set(campaignId, { ref, rows });
    else if (ref) this.histories.delete(campaignId);
    return { rows, complete };
  }

  private async step(contract: CampaignContract, unit: string, txHash: string): Promise<ActivityStep> {
    const known = this.steps.get(txHash);
    if (known) return known;
    const utxos = await this.reads.get(`txs/${txHash}/utxos`);
    const output = (utxos.outputs as { address: string; inline_datum?: string | null; amount: { unit: string }[] }[]).find(
      (o) => o.address === contract.scripts.address && o.inline_datum && o.amount.some((a) => a.unit === unit),
    );
    let next: CampaignDatum | null = null;
    try {
      next = output ? decodeDatum(output.inline_datum!) : null;
    } catch {
      throw new Error("Unreadable campaign datum");
    }
    const step = { next };
    this.steps.set(txHash, step);
    return step;
  }

  private async requiredSigners(txHash: string): Promise<string[] | null> {
    const known = this.approvers.get(txHash);
    if (known) return known;
    let raw: { cbor?: string };
    try {
      raw = await this.reads.get(`txs/${txHash}/cbor`);
    } catch {
      return null;
    }
    let found: string[];
    try {
      found = raw.cbor ? witnessSignersFromTxCbor(raw.cbor) : [];
    } catch {
      found = [];
    }
    if (!found.length) return null;
    this.approvers.set(txHash, found);
    return found;
  }

  private resolved(deployment: PreprodDeployment): Promise<ResolvedAttribution> {
    const key = deployment.campaignId;
    let pending = this.attributions.get(key);
    if (!pending) {
      pending = resolveAttribution(deployment.attribution, this.reads as BlockfrostProvider).catch((error: unknown) => {
        this.attributions.delete(key);
        throw error;
      });
      this.attributions.set(key, pending);
    }
    return pending;
  }

  private async current(): Promise<Session & { utxo: UTxO; datum: CampaignDatum }> {
    const session = this.session;
    if (!session) throw new Error("Connect a wallet first.");
    const found = await session.contract.fetchCampaign(session.deployment.campaignId);
    if (!found) throw new Error(`Campaign ${session.deployment.campaignId} was not found on preprod.`);
    return { ...session, ...found };
  }

  private async submit(built: BuiltTx, signers?: BrowserWallet[]): Promise<string> {
    this.onStage?.("signing");
    this.onProgress?.("Waiting for your wallet to approve the transaction…");
    await built.sign(signers ? { signers, partial: false } : undefined);
    this.onStage?.("submitting");
    this.onProgress?.("Submitting the transaction to the network…");
    return submitOnce(built, this.provider);
  }
}
