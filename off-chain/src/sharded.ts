import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  applyParamsToScript,
  type Asset,
  type BuiltTx,
  certificate,
  type Data,
  deserializeAddress,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  mint,
  networkConfig,
  type NetworkInput,
  output,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  serializeRewardAddress,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  authorizationParts,
  credentialToData,
  nftNameFromRef,
  slotStart,
  type Credential,
} from "@contracts-library/meshjs";

import {
  bitmapEmpty,
  bitmapIsSet,
  bitmapSet,
  DEFAULT_TTL_MS,
  MAX_LEAVES,
  NO_STAKE,
  outputMinLovelace,
  type Phase,
  publishTtl,
  receiptName,
  type RewardLeaf,
  treeDepth,
} from "./campaign.js";
import {
  type CampaignProvider,
  findSettingsUtxo,
  getBundledValidators,
  LANGUAGE_VERSION,
  type SettingsRef,
} from "./contract.js";
import { quorumParts, type QuorumApproval } from "./quorum.js";
import { chainTime } from "./settings.js";

export const DEFAULT_SHARD_COUNT = 16;
export const MAX_SHARDS = 64;
export const DEFAULT_DISPUTE_BOND = 5_000_000n;
export const DEFAULT_MAX_DISPUTES = 3;
export const DEFAULT_REFUND_BATCH_SIZE = 16;

export type Dispute = {
  holderPkh: string;
  holderSkh: string;
  reasonHash: string;
  bond: bigint;
};

export type ConfigState = {
  campaignId: string;
  sponsor: Credential;
  operator: Credential;
  rewardPolicy: string;
  rewardName: string;
  configReserve: bigint;
  disputeWindow: number;
  minClaimWindow: number;
  claimDeadline: number;
  maxVetoes: number;
  vetoes: number;
  shardCount: number;
  totalLeavesCap: number;
  disputeBond: bigint;
  maxDisputes: number;
  disputes: Dispute[];
  phase: Phase;
};

export type ShardState = {
  campaignId: string;
  shardIndex: number;
  leafStart: number;
  leafEnd: number;
  reserve: bigint;
  claimed: string;
};

export type ShardedDatum =
  | { kind: "config"; state: ConfigState }
  | { kind: "shard"; state: ShardState };

export type ShardPlan = {
  shardIndex: number;
  leafStart: number;
  leafEnd: number;
  budget: bigint;
  reserve: bigint;
  claimed: string;
};

export type ShardedCampaignTerms = {
  budget: bigint;
  leaves?: RewardLeaf[];
  shardCount?: number;
  totalLeavesCap?: number;
  rewardPolicy?: string;
  rewardName?: string;
  disputeWindow: number;
  minClaimWindow: number;
  claimDeadline: number;
  maxVetoes: number;
  disputeBond?: bigint;
  maxDisputes?: number;
  operator?: Credential;
  /**
   * POSIX ms the create transaction stays valid until. Defaults to now + TTL. Callers that
   * compute the split themselves pin it, so the split's end slot can be read back from the
   * transaction (validity end minus a known margin) by anyone recomputing it later.
   */
  validUntil?: number;
};

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
};

export function shardTokenName(campaignId: string, shardIndex: number): string {
  if (!Number.isSafeInteger(shardIndex) || shardIndex < 0 || shardIndex >= MAX_SHARDS) {
    throw new RangeError(`shardIndex ${shardIndex} out of range`);
  }
  const suffix = new Uint8Array(4);
  new DataView(suffix.buffer).setUint32(0, shardIndex);
  const id = hexToBytes(campaignId);
  const data = new Uint8Array(id.length + suffix.length);
  data.set(id);
  data.set(suffix, id.length);
  return bytesToHex(blake2b(data, { dkLen: 32 }));
}

function phaseToData(phase: Phase): Data {
  switch (phase.kind) {
    case "funded":
      return mConStr0([]);
    case "proposed":
      return mConStr1([phase.root, phase.totalLeaves, phase.totalAmount, phase.disputeEnd]);
    case "vetoed":
      return mConStr2([]);
  }
}

function disputeToData(d: Dispute): Data {
  return mConStr0([d.holderPkh, d.holderSkh, d.reasonHash, d.bond]);
}

export function shardedDatumToData(datum: ShardedDatum): Data {
  if (datum.kind === "config") {
    const c = datum.state;
    return mConStr0([
      mConStr0([
        c.campaignId,
        credentialToData(c.sponsor),
        credentialToData(c.operator),
        c.rewardPolicy,
        c.rewardName,
        c.configReserve,
        c.disputeWindow,
        c.minClaimWindow,
        c.claimDeadline,
        c.maxVetoes,
        c.vetoes,
        c.shardCount,
        c.totalLeavesCap,
        c.disputeBond,
        c.maxDisputes,
        c.disputes.map(disputeToData),
        phaseToData(c.phase),
      ]),
    ]);
  }
  const s = datum.state;
  return mConStr1([
    mConStr0([s.campaignId, s.shardIndex, s.leafStart, s.leafEnd, s.reserve, s.claimed]),
  ]);
}

function bytesOf(v: PlutusJson | undefined): string {
  if (v?.bytes === undefined) throw new Error("Sharded datum: expected bytes");
  return v.bytes;
}

function intOf(v: PlutusJson | undefined): bigint {
  if (v?.int === undefined) throw new Error("Sharded datum: expected int");
  return BigInt(v.int);
}

function numOf(v: PlutusJson | undefined): number {
  const n = intOf(v);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error("Sharded datum: integer out of safe range");
  }
  return Number(n);
}

function constrOf(v: PlutusJson | undefined): number {
  if (typeof v?.constructor !== "number" && typeof v?.constructor !== "bigint") {
    throw new Error("Sharded datum: expected constructor");
  }
  return Number(v.constructor);
}

function credentialOf(v: PlutusJson | undefined): Credential {
  const hash = bytesOf(v?.fields?.[0]);
  const k = constrOf(v);
  if (k === 0) return { kind: "key", hash };
  if (k === 1) return { kind: "script", hash };
  throw new Error("Sharded datum: unknown credential");
}

function phaseOf(v: PlutusJson | undefined): Phase {
  switch (constrOf(v)) {
    case 0:
      return { kind: "funded" };
    case 1: {
      const f = v?.fields ?? [];
      return {
        kind: "proposed",
        root: bytesOf(f[0]),
        totalLeaves: numOf(f[1]),
        totalAmount: intOf(f[2]),
        disputeEnd: numOf(f[3]),
      };
    }
    case 2:
      return { kind: "vetoed" };
    default:
      throw new Error("Sharded datum: unknown phase");
  }
}

function disputeOf(v: PlutusJson | undefined): Dispute {
  const f = v?.fields ?? [];
  if (constrOf(v) !== 0 || f.length !== 4) throw new Error("Sharded datum: invalid dispute");
  return {
    holderPkh: bytesOf(f[0]),
    holderSkh: bytesOf(f[1]),
    reasonHash: bytesOf(f[2]),
    bond: intOf(f[3]),
  };
}

export function decodeShardedDatum(datumCbor: string): ShardedDatum {
  const outer = deserializeDatum<PlutusJson>(datumCbor);
  const tag = constrOf(outer);
  const inner = outer.fields?.[0];
  const f = inner?.fields ?? [];
  if (tag === 0 && constrOf(inner) === 0 && f.length === 17) {
    const rawDisputes = f[15]?.list ?? [];
    return {
      kind: "config",
      state: {
        campaignId: bytesOf(f[0]),
        sponsor: credentialOf(f[1]),
        operator: credentialOf(f[2]),
        rewardPolicy: bytesOf(f[3]),
        rewardName: bytesOf(f[4]),
        configReserve: intOf(f[5]),
        disputeWindow: numOf(f[6]),
        minClaimWindow: numOf(f[7]),
        claimDeadline: numOf(f[8]),
        maxVetoes: numOf(f[9]),
        vetoes: numOf(f[10]),
        shardCount: numOf(f[11]),
        totalLeavesCap: numOf(f[12]),
        disputeBond: intOf(f[13]),
        maxDisputes: numOf(f[14]),
        disputes: rawDisputes.map(disputeOf),
        phase: phaseOf(f[16]),
      },
    };
  }
  if (tag === 1 && constrOf(inner) === 0 && f.length === 6) {
    return {
      kind: "shard",
      state: {
        campaignId: bytesOf(f[0]),
        shardIndex: numOf(f[1]),
        leafStart: numOf(f[2]),
        leafEnd: numOf(f[3]),
        reserve: intOf(f[4]),
        claimed: bytesOf(f[5]),
      },
    };
  }
  throw new Error("Not a sharded campaign datum");
}

/** Compute exact min-UTxO reserve for a shard output based on its actual datum size. */
export function computeShardReserve(opts: {
  address: string;
  policyId: string;
  campaignId: string;
  shardIndex: number;
  leafStart: number;
  leafEnd: number;
  rewardUnit?: string;
}): bigint {
  const claimed = bitmapEmpty(Math.max(0, opts.leafEnd - opts.leafStart));
  const datum = shardedDatumToData({
    kind: "shard",
    state: {
      campaignId: opts.campaignId,
      shardIndex: opts.shardIndex,
      leafStart: opts.leafStart,
      leafEnd: opts.leafEnd,
      reserve: 2_000_000n,
      claimed,
    },
  });
  const token = opts.policyId + shardTokenName(opts.campaignId, opts.shardIndex);
  const assets: Asset[] = [
    { unit: "lovelace", quantity: "2000000" },
    { unit: token, quantity: "1" },
  ];
  if (opts.rewardUnit && opts.rewardUnit !== "lovelace") {
    assets.push({ unit: opts.rewardUnit, quantity: "1" });
  }
  // Add a small 100k lovelace buffer over exact ledger minimum for integer width growth.
  return outputMinLovelace(opts.address, assets, datum) + 100_000n;
}

export function computeConfigReserve(opts: {
  address: string;
  policyId: string;
  campaignId: string;
  sponsor: Credential;
  operator: Credential;
  maxDisputes: number;
}): bigint {
  const maxDisputeStubs: Dispute[] = Array.from({ length: Math.max(1, opts.maxDisputes) }, () => ({
    holderPkh: "11".repeat(28),
    holderSkh: "22".repeat(28),
    reasonHash: "33".repeat(32),
    bond: DEFAULT_DISPUTE_BOND,
  }));
  const datum = shardedDatumToData({
    kind: "config",
    state: {
      campaignId: opts.campaignId,
      sponsor: opts.sponsor,
      operator: opts.operator,
      rewardPolicy: "",
      rewardName: "",
      configReserve: 3_000_000n,
      disputeWindow: 600_000,
      minClaimWindow: 3_600_000,
      claimDeadline: 1_900_000_000_000,
      maxVetoes: 2,
      vetoes: 0,
      shardCount: DEFAULT_SHARD_COUNT,
      totalLeavesCap: MAX_LEAVES,
      disputeBond: DEFAULT_DISPUTE_BOND,
      maxDisputes: opts.maxDisputes,
      disputes: maxDisputeStubs,
      phase: {
        kind: "proposed",
        root: "ff".repeat(32),
        totalLeaves: MAX_LEAVES,
        totalAmount: 100_000_000_000n,
        disputeEnd: 1_800_000_000_000,
      },
    },
  });
  const assets: Asset[] = [
    { unit: "lovelace", quantity: "3000000" },
    { unit: opts.policyId + opts.campaignId, quantity: "1" },
  ];
  return outputMinLovelace(opts.address, assets, datum) + 200_000n;
}

/**
 * Partition leaves (or a leaf capacity) across N contiguous shards so that:
 * - Every leaf index belongs to exactly one shard.
 * - Sum of shard budgets equals totalBudget exactly.
 * - Each shard reserve is computed from its actual datum size.
 */
export function partitionShards(opts: {
  budget: bigint;
  shardCount: number;
  leaves?: RewardLeaf[];
  totalLeavesCap?: number;
  reserveFor?: (shardIndex: number, leafStart: number, leafEnd: number) => bigint;
}): ShardPlan[] {
  const { budget, shardCount, leaves } = opts;
  if (!Number.isInteger(shardCount) || shardCount < 1 || shardCount > MAX_SHARDS) {
    throw new RangeError(`shardCount must be between 1 and ${MAX_SHARDS}`);
  }
  if (budget <= 0n) throw new RangeError("budget must be positive");

  const cap = opts.totalLeavesCap ?? Math.max(leaves?.length ?? 0, shardCount);
  if (!Number.isInteger(cap) || cap < 1 || cap > MAX_LEAVES) {
    throw new RangeError(`totalLeavesCap must be between 1 and ${MAX_LEAVES}`);
  }

  const baseSize = Math.floor(cap / shardCount);
  const extra = cap % shardCount;
  const plans: ShardPlan[] = [];
  let cursor = 0;

  if (leaves && leaves.length > 0) {
    const byIndex = new Map(leaves.map((l) => [l.index, l.amount]));
    let allocated = 0n;
    for (let i = 0; i < shardCount; i++) {
      const size = baseSize + (i < extra ? 1 : 0);
      const leafStart = cursor;
      const leafEnd = cursor + size;
      cursor = leafEnd;
      let slice = 0n;
      for (let idx = leafStart; idx < leafEnd; idx++) {
        slice += byIndex.get(idx) ?? 0n;
      }
      allocated += slice;
      plans.push({
        shardIndex: i,
        leafStart,
        leafEnd,
        budget: slice,
        reserve: opts.reserveFor ? opts.reserveFor(i, leafStart, leafEnd) : 2_000_000n,
        claimed: bitmapEmpty(leafEnd - leafStart),
      });
    }
    const dust = budget - allocated;
    if (dust < 0n) {
      throw new RangeError(`Leaf amounts (${allocated}) exceed total budget (${budget})`);
    }
    if (dust > 0n) {
      plans[0]!.budget += dust;
    }
  } else {
    const perShard = budget / BigInt(shardCount);
    const rem = budget % BigInt(shardCount);
    for (let i = 0; i < shardCount; i++) {
      const size = baseSize + (i < extra ? 1 : 0);
      const leafStart = cursor;
      const leafEnd = cursor + size;
      cursor = leafEnd;
      plans.push({
        shardIndex: i,
        leafStart,
        leafEnd,
        budget: perShard + (i === 0 ? rem : 0n),
        reserve: opts.reserveFor ? opts.reserveFor(i, leafStart, leafEnd) : 2_000_000n,
        claimed: bitmapEmpty(leafEnd - leafStart),
      });
    }
  }

  return plans;
}

export function shardForLeaf<T extends Pick<ShardState, "shardIndex" | "leafStart" | "leafEnd">>(
  shards: T[],
  leafIndex: number,
): T | undefined {
  return shards.find((s) => leafIndex >= s.leafStart && leafIndex < s.leafEnd);
}

export function isLeafClaimedInShard(shard: ShardState, leafIndex: number): boolean {
  if (leafIndex < shard.leafStart || leafIndex >= shard.leafEnd) return false;
  return bitmapIsSet(shard.claimed, leafIndex - shard.leafStart);
}

export function shardedRewardUnit(cfg: Pick<ConfigState, "rewardPolicy" | "rewardName">): string {
  return cfg.rewardPolicy === "" ? "lovelace" : cfg.rewardPolicy + cfg.rewardName;
}

export function shardClaimable(cfg: ConfigState, shard: ShardState, utxo: UTxO): bigint {
  const unit = shardedRewardUnit(cfg);
  const raw = BigInt(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
  if (unit !== "lovelace") return raw;
  return raw > shard.reserve ? raw - shard.reserve : 0n;
}

export type ShardedScripts = {
  policyId: string;
  address: string;
  rewardAddress: string;
  mintScript: string;
  spendScript: string;
  withdrawScript: string;
  receiptPolicyId: string;
  receiptScript: string;
};

export function shardedScripts(
  settings: SettingsRef,
  network: NetworkInput,
  validators = getBundledValidators(),
): ShardedScripts {
  const params = [settings.policyId, settings.tokenName];
  const mintScript = applyParamsToScript(validators.shardedMint, params);
  const spendScript = applyParamsToScript(validators.shardedSpend, params);
  const withdrawScript = applyParamsToScript(validators.shardedWithdraw, params);
  const policyId = resolveScriptHash(mintScript, LANGUAGE_VERSION);
  const networkId = networkConfig(network).networkId === 1 ? 1 : 0;
  const address = serializePlutusScript({ code: spendScript, version: LANGUAGE_VERSION }, undefined, networkId).address;
  const rewardAddress = serializeRewardAddress(policyId, true, networkId);
  const receiptScript = applyParamsToScript(validators.shardedReceipt, [policyId]);
  const receiptPolicyId = resolveScriptHash(receiptScript, LANGUAGE_VERSION);
  return {
    policyId,
    address,
    rewardAddress,
    mintScript,
    spendScript,
    withdrawScript,
    receiptPolicyId,
    receiptScript,
  };
}

function valueRecord(assets: Asset[], unit: string, delta: bigint, minLovelace = 0n): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const a of assets) out[a.unit] = (out[a.unit] ?? 0n) + BigInt(a.quantity);
  const next = (out[unit] ?? 0n) + delta;
  if (next < 0n) throw new Error("Output value cannot become negative");
  if (next === 0n && unit !== "lovelace") delete out[unit];
  else out[unit] = next;
  if ((out.lovelace ?? 0n) < minLovelace) out.lovelace = minLovelace;
  return out;
}

export type ShardedContractInput = {
  provider: CampaignProvider;
  network: NetworkInput;
  settings: SettingsRef;
  wallet?: TxWallet;
  ttlMs?: number;
};

export type FetchedShardedCampaign = {
  config: { utxo: UTxO; state: ConfigState };
  shards: { utxo: UTxO; state: ShardState }[];
};

export class ShardedCampaignContract {
  readonly scripts: ShardedScripts;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly ttl: number;

  constructor(private readonly input: ShardedContractInput) {
    const validators = getBundledValidators();
    const params = [input.settings.policyId, input.settings.tokenName];
    const mintScript = applyParamsToScript(validators.shardedMint, params);
    const spendScript = applyParamsToScript(validators.shardedSpend, params);
    const withdrawScript = applyParamsToScript(validators.shardedWithdraw, params);
    const policyId = resolveScriptHash(mintScript, LANGUAGE_VERSION);
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    const address = this.builder.scriptAddress({ code: spendScript, version: LANGUAGE_VERSION });
    const rewardAddress = serializeRewardAddress(policyId, true, this.networkId);
    const receiptScript = applyParamsToScript(validators.shardedReceipt, [policyId]);
    const receiptPolicyId = resolveScriptHash(receiptScript, LANGUAGE_VERSION);
    this.scripts = {
      policyId,
      address,
      rewardAddress,
      mintScript,
      spendScript,
      withdrawScript,
      receiptPolicyId,
      receiptScript,
    };
    this.ttl = input.ttlMs ?? DEFAULT_TTL_MS;
  }

  private payer(): TxWallet {
    if (this.input.wallet === undefined) throw new Error("Connect a wallet to build transactions.");
    return this.input.wallet;
  }

  private alignUp(time: number): number {
    const start = slotStart(this.builder, time);
    return start >= time ? start : this.builder.timeAt(this.builder.slotAt(time) + 1);
  }

  async isCoordinatorRegistered(): Promise<boolean> {
    try {
      const account = await this.input.provider.fetchAccountInfo(this.scripts.rewardAddress);
      return account.active;
    } catch {
      return false;
    }
  }

  async registerCoordinator(): Promise<BuiltTx> {
    return this.builder.build(
      [certificate.legacyStakeRegistration({ stake: this.scripts.rewardAddress })],
      { payer: this.payer() },
    );
  }

  async fetchCampaign(campaignId: string): Promise<FetchedShardedCampaign | undefined> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.address);
    let config: { utxo: UTxO; state: ConfigState } | undefined;
    const shards: { utxo: UTxO; state: ShardState }[] = [];
    const target = campaignId.toLowerCase();

    for (const utxo of utxos) {
      if (!utxo.output.plutusData) continue;
      let decoded: ShardedDatum;
      try {
        decoded = decodeShardedDatum(utxo.output.plutusData);
      } catch {
        continue;
      }
      if (decoded.kind === "config" && decoded.state.campaignId.toLowerCase() === target) {
        const hasNft = utxo.output.amount.some(
          (a) => a.unit.toLowerCase() === (this.scripts.policyId + target).toLowerCase() && a.quantity === "1",
        );
        if (hasNft) config = { utxo, state: decoded.state };
      } else if (decoded.kind === "shard" && decoded.state.campaignId.toLowerCase() === target) {
        const expectedNft = (
          this.scripts.policyId + shardTokenName(decoded.state.campaignId, decoded.state.shardIndex)
        ).toLowerCase();
        const hasNft = utxo.output.amount.some((a) => a.unit.toLowerCase() === expectedNft && a.quantity === "1");
        if (hasNft) shards.push({ utxo, state: decoded.state });
      }
    }

    if (!config) return undefined;
    shards.sort((a, b) => a.state.shardIndex - b.state.shardIndex);
    return { config, shards };
  }

  async create(
    terms: ShardedCampaignTerms,
  ): Promise<{ built: BuiltTx; campaignId: string; shards: ShardPlan[]; configReserve: bigint }> {
    const { utxos, changeAddress } = await this.builder.readPayer(this.payer());
    const seed = utxos[0];
    if (!seed) throw new Error("No UTxOs found in wallet");
    const { pubKeyHash } = deserializeAddress(changeAddress);
    if (!pubKeyHash) throw new Error("Wallet change address has no payment key");
    const sponsor: Credential = { kind: "key", hash: pubKeyHash };
    const operator = terms.operator ?? sponsor;
    const campaignId = nftNameFromRef({ txHash: seed.txHash, outputIndex: seed.outputIndex });
    const rewardPolicy = terms.rewardPolicy ?? "";
    const rewardName = terms.rewardName ?? "";
    const unit = rewardPolicy === "" ? "lovelace" : rewardPolicy + rewardName;
    const shardCount = terms.shardCount ?? DEFAULT_SHARD_COUNT;
    const disputeBond = terms.disputeBond ?? DEFAULT_DISPUTE_BOND;
    const maxDisputes = terms.maxDisputes ?? DEFAULT_MAX_DISPUTES;

    const now = await chainTime(this.input.provider);
    if (terms.validUntil !== undefined && terms.validUntil <= now) {
      throw new Error("The transaction's validity window has already passed. Try again.");
    }
    const until = terms.validUntil ?? slotStart(this.builder, now + this.ttl);
    const earliest = until + 2 * (terms.maxVetoes + 1) * terms.disputeWindow + terms.minClaimWindow;
    if (terms.claimDeadline < earliest) {
      throw new Error(`claimDeadline must be at least ${earliest}`);
    }

    const plans = partitionShards({
      budget: terms.budget,
      shardCount,
      leaves: terms.leaves,
      totalLeavesCap: terms.totalLeavesCap,
      reserveFor: (shardIndex, leafStart, leafEnd) =>
        computeShardReserve({
          address: this.scripts.address,
          policyId: this.scripts.policyId,
          campaignId,
          shardIndex,
          leafStart,
          leafEnd,
          rewardUnit: unit,
        }),
    });
    const totalLeavesCap = plans[plans.length - 1]!.leafEnd;
    const configReserve = computeConfigReserve({
      address: this.scripts.address,
      policyId: this.scripts.policyId,
      campaignId,
      sponsor,
      operator,
      maxDisputes,
    });

    const configDatum: ShardedDatum = {
      kind: "config",
      state: {
        campaignId,
        sponsor,
        operator,
        rewardPolicy,
        rewardName,
        configReserve,
        disputeWindow: terms.disputeWindow,
        minClaimWindow: terms.minClaimWindow,
        claimDeadline: terms.claimDeadline,
        maxVetoes: terms.maxVetoes,
        vetoes: 0,
        shardCount,
        totalLeavesCap,
        disputeBond,
        maxDisputes,
        disputes: [],
        phase: { kind: "funded" },
      },
    };

    const mintedAssets: Record<string, bigint> = { [campaignId]: 1n };
    for (const plan of plans) {
      mintedAssets[shardTokenName(campaignId, plan.shardIndex)] = 1n;
    }

    const settingsUtxo = await findSettingsUtxo(this.input.provider, this.input.settings);
    if (!settingsUtxo) throw new Error("Settings UTxO not found.");

    const shardOutputs = plans.map((plan) => {
      const nft = this.scripts.policyId + shardTokenName(campaignId, plan.shardIndex);
      const val: Record<string, bigint> =
        rewardPolicy === ""
          ? { lovelace: plan.reserve + plan.budget, [nft]: 1n }
          : plan.budget > 0n
            ? { lovelace: plan.reserve, [unit]: plan.budget, [nft]: 1n }
            : { lovelace: plan.reserve, [nft]: 1n };
      const shardDatum: ShardedDatum = {
        kind: "shard",
        state: {
          campaignId,
          shardIndex: plan.shardIndex,
          leafStart: plan.leafStart,
          leafEnd: plan.leafEnd,
          reserve: plan.reserve,
          claimed: plan.claimed,
        },
      };
      return output({
        label: `shard-${plan.shardIndex}`,
        address: this.scripts.address,
        value: val,
        datum: { type: "inline", data: shardedDatumToData(shardDatum) },
      });
    });

    const built = await this.builder.build(
      [
        authorizationParts(sponsor, undefined),
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: { code: this.scripts.mintScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) =>
              mConStr0([mConStr0([seed.txHash, seed.outputIndex]), shardCount, tx.output("config")]),
          },
          assets: mintedAssets,
        }),
        output({
          label: "config",
          address: this.scripts.address,
          value: { lovelace: configReserve, [this.scripts.policyId + campaignId]: 1n },
          datum: { type: "inline", data: shardedDatumToData(configDatum) },
        }),
        ...shardOutputs,
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        validity({ until }),
      ],
      { payer: this.payer() },
    );

    return { built, campaignId, shards: plans, configReserve };
  }

  async publishRoot(
    configUtxo: UTxO,
    root: { root: string; totalLeaves: number; totalAmount: bigint },
    approval?: QuorumApproval,
  ): Promise<{ built: BuiltTx; disputeEnd: number }> {
    const decoded = decodeShardedDatum(configUtxo.output.plutusData!);
    if (decoded.kind !== "config") throw new Error("Expected Config UTxO");
    const cfg = decoded.state;
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, now + publishTtl(this.ttl, cfg.disputeWindow));
    const disputeEnd = until + cfg.disputeWindow;
    if (disputeEnd + cfg.minClaimWindow > cfg.claimDeadline) {
      throw new Error("Too late to publish root before claim deadline.");
    }
    const next: ShardedDatum = {
      kind: "config",
      state: {
        ...cfg,
        phase: {
          kind: "proposed",
          root: root.root,
          totalLeaves: root.totalLeaves,
          totalAmount: root.totalAmount,
          disputeEnd,
        },
      },
    };
    const built = await this.builder.build(
      [
        approval ? quorumParts(cfg.operator, approval) : authorizationParts(cfg.operator, undefined),
        spend.plutus({
          utxo: configUtxo,
          script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) => mConStr0([root.root, root.totalLeaves, root.totalAmount, tx.output("config")]),
          },
          label: "config-in",
        }),
        output({
          label: "config",
          address: configUtxo.output.address,
          value: valueRecord(configUtxo.output.amount, "lovelace", 0n, cfg.configReserve),
          datum: { type: "inline", data: shardedDatumToData(next) },
        }),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
    return { built, disputeEnd };
  }

  async veto(configUtxo: UTxO): Promise<BuiltTx> {
    const decoded = decodeShardedDatum(configUtxo.output.plutusData!);
    if (decoded.kind !== "config" || decoded.state.phase.kind !== "proposed") {
      throw new Error("No proposed root to veto.");
    }
    const cfg = decoded.state;
    const phase = cfg.phase;
    if (phase.kind !== "proposed") throw new Error("No proposed root to veto.");
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, Math.min(now + this.ttl, phase.disputeEnd));
    const next: ShardedDatum = {
      kind: "config",
      state: { ...cfg, phase: { kind: "vetoed" }, vetoes: cfg.vetoes + 1 },
    };
    return this.builder.build(
      [
        authorizationParts(cfg.sponsor, undefined),
        spend.plutus({
          utxo: configUtxo,
          script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
          redeemer: { data: (tx) => mConStr1([tx.output("config")]) },
          label: "config-in",
        }),
        output({
          label: "config",
          address: configUtxo.output.address,
          value: valueRecord(configUtxo.output.amount, "lovelace", 0n, cfg.configReserve),
          datum: { type: "inline", data: shardedDatumToData(next) },
        }),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
  }

  async openDispute(
    configUtxo: UTxO,
    leaf: RewardLeaf,
    proof: string[],
    reasonHash: string,
  ): Promise<BuiltTx> {
    const decoded = decodeShardedDatum(configUtxo.output.plutusData!);
    if (decoded.kind !== "config" || decoded.state.phase.kind !== "proposed") {
      throw new Error("No proposed root to dispute.");
    }
    const cfg = decoded.state;
    const phase = cfg.phase;
    if (phase.kind !== "proposed") throw new Error("No proposed root to dispute.");
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, Math.min(now + this.ttl, phase.disputeEnd));
    const next: ShardedDatum = {
      kind: "config",
      state: {
        ...cfg,
        disputes: [
          ...cfg.disputes,
          { holderPkh: leaf.pkh, holderSkh: leaf.skh, reasonHash, bond: cfg.disputeBond },
        ],
      },
    };
    return this.builder.build(
      [
        authorizationParts({ kind: "key", hash: leaf.pkh }, undefined),
        spend.plutus({
          utxo: configUtxo,
          script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) =>
              mConStr3([
                leaf.index,
                leaf.pkh,
                leaf.skh,
                leaf.amount,
                proof,
                reasonHash,
                tx.output("config"),
              ]),
          },
          label: "config-in",
        }),
        output({
          label: "config",
          address: configUtxo.output.address,
          value: valueRecord(configUtxo.output.amount, "lovelace", cfg.disputeBond, cfg.configReserve),
          datum: { type: "inline", data: shardedDatumToData(next) },
        }),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
  }

  async resolveDispute(
    configUtxo: UTxO,
    disputeIndex: number,
    uphold: boolean,
    approval?: QuorumApproval,
  ): Promise<BuiltTx> {
    const decoded = decodeShardedDatum(configUtxo.output.plutusData!);
    if (decoded.kind !== "config") throw new Error("Expected Config UTxO");
    const cfg = decoded.state;
    const dispute = cfg.disputes[disputeIndex];
    if (!dispute) throw new Error(`No open dispute at index ${disputeIndex}`);
    const rest = cfg.disputes.filter((_, i) => i !== disputeIndex);
    const next: ShardedDatum = {
      kind: "config",
      state: {
        ...cfg,
        disputes: rest,
        phase: uphold ? { kind: "vetoed" } : cfg.phase,
      },
    };
    const tag = mConStr0([configUtxo.input.txHash, configUtxo.input.outputIndex]);
    const payTo = serializeAddressObj(
      pubKeyAddress(dispute.holderPkh, dispute.holderSkh === NO_STAKE ? undefined : dispute.holderSkh),
      this.networkId,
    );
    const parts = [
      approval ? quorumParts(cfg.operator, approval) : authorizationParts(cfg.operator, undefined),
      spend.plutus({
        utxo: configUtxo,
        script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
        redeemer: {
          data: (tx) =>
            mConStr(4, [
              disputeIndex,
              uphold ? mConStr1([]) : mConStr0([]),
              tx.output("config"),
              uphold ? tx.output("bond-return") : 0,
            ]),
        },
        label: "config-in",
      }),
      output({
        label: "config",
        address: configUtxo.output.address,
        value: valueRecord(
          configUtxo.output.amount,
          "lovelace",
          uphold ? -dispute.bond : 0n,
          cfg.configReserve,
        ),
        datum: { type: "inline", data: shardedDatumToData(next) },
      }),
      ...(uphold
        ? [
            output({
              label: "bond-return",
              address: payTo,
              value: { lovelace: dispute.bond },
              datum: { type: "inline", data: tag },
            }),
          ]
        : []),
    ];
    return this.builder.build(parts, { payer: this.payer() });
  }

  async claim(
    configUtxo: UTxO,
    shardUtxo: UTxO,
    leaf: RewardLeaf,
    proof: string[],
  ): Promise<BuiltTx> {
    const cfgDecoded = decodeShardedDatum(configUtxo.output.plutusData!);
    const shardDecoded = decodeShardedDatum(shardUtxo.output.plutusData!);
    if (cfgDecoded.kind !== "config" || shardDecoded.kind !== "shard") {
      throw new Error("Expected Config reference UTxO and Shard UTxO.");
    }
    const cfg = cfgDecoded.state;
    const shard = shardDecoded.state;
    if (cfg.phase.kind !== "proposed") throw new Error("No root is published.");
    if (cfg.disputes.length > 0) throw new Error("Claims are blocked while a dispute is open.");
    if (leaf.index < shard.leafStart || leaf.index >= shard.leafEnd) {
      throw new Error(`Leaf ${leaf.index} does not belong to shard ${shard.shardIndex}.`);
    }
    if (proof.length !== treeDepth(cfg.phase.totalLeaves)) {
      throw new Error("Proof depth does not match published totalLeaves.");
    }
    const localIndex = leaf.index - shard.leafStart;
    if (bitmapIsSet(shard.claimed, localIndex)) throw new Error("Reward already claimed.");

    const now = await chainTime(this.input.provider);
    const from = this.alignUp(Math.max(cfg.phase.disputeEnd, now));
    const until = slotStart(this.builder, Math.min(from + this.ttl, cfg.claimDeadline));
    if (until <= from) throw new Error("The claim window is closed.");

    const nextShard: ShardedDatum = {
      kind: "shard",
      state: { ...shard, claimed: bitmapSet(shard.claimed, localIndex) },
    };
    const unit = shardedRewardUnit(cfg);
    const payTo = serializeAddressObj(
      pubKeyAddress(leaf.pkh, leaf.skh === NO_STAKE ? undefined : leaf.skh),
      this.networkId,
    );
    const name = receiptName(cfg.campaignId, leaf.index);
    const receipt = this.scripts.receiptPolicyId + name;
    const tag = mConStr0([shardUtxo.input.txHash, shardUtxo.input.outputIndex]);
    const basePay =
      unit === "lovelace"
        ? [
            { unit: "lovelace", quantity: leaf.amount.toString() },
            { unit: receipt, quantity: "1" },
          ]
        : [
            { unit: "lovelace", quantity: "1500000" },
            { unit, quantity: leaf.amount.toString() },
            { unit: receipt, quantity: "1" },
          ];
    const minLovelace = outputMinLovelace(payTo, basePay, tag);
    const paidValue: Record<string, bigint> =
      unit === "lovelace"
        ? { lovelace: leaf.amount > minLovelace ? leaf.amount : minLovelace, [receipt]: 1n }
        : { lovelace: minLovelace, [unit]: leaf.amount, [receipt]: 1n };

    return this.builder.build(
      [
        referenceInput({ utxo: configUtxo, label: "config-ref" }),
        spend.plutus({
          utxo: shardUtxo,
          script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) =>
              mConStr2([
                leaf.index,
                leaf.pkh,
                leaf.skh,
                leaf.amount,
                proof,
                mConStr0([configUtxo.input.txHash, configUtxo.input.outputIndex]),
                tx.output("shard"),
                tx.output("pay"),
              ]),
          },
          label: "shard-in",
        }),
        output({
          label: "shard",
          address: shardUtxo.output.address,
          value: valueRecord(shardUtxo.output.amount, unit, -leaf.amount, shard.reserve),
          datum: { type: "inline", data: shardedDatumToData(nextShard) },
        }),
        mint.plutus({
          script: { code: this.scripts.receiptScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [name]: 1n },
          label: "receipt",
        }),
        output({
          label: "pay",
          address: payTo,
          value: paidValue,
          datum: { type: "inline", data: tag },
        }),
        validity({ from, until }),
      ],
      { payer: this.payer() },
    );
  }

  async refundBatch(
    configUtxo: UTxO,
    shardUtxos: UTxO[],
    includeConfig: boolean,
  ): Promise<BuiltTx> {
    const cfgDecoded = decodeShardedDatum(configUtxo.output.plutusData!);
    if (cfgDecoded.kind !== "config") throw new Error("Expected Config UTxO");
    const cfg = cfgDecoded.state;
    const now = await chainTime(this.input.provider);
    const from = this.alignUp(Math.max(cfg.claimDeadline + 1, now));

    const burnAssets: Record<string, bigint> = {};
    const spends = shardUtxos.map((u, idx) => {
      const dec = decodeShardedDatum(u.output.plutusData!);
      if (dec.kind !== "shard") throw new Error("Expected Shard UTxO");
      burnAssets[shardTokenName(dec.state.campaignId, dec.state.shardIndex)] = -1n;
      return spend.plutus({
        utxo: u,
        script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
        redeemer: { data: mConStr(5, []) },
        label: `refund-shard-${idx}`,
      });
    });

    if (includeConfig) {
      burnAssets[cfg.campaignId] = -1n;
      spends.push(
        spend.plutus({
          utxo: configUtxo,
          script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr(5, []) },
          label: "refund-config",
        }),
      );
    }

    const configRefData = mConStr0([configUtxo.input.txHash, configUtxo.input.outputIndex]);
    return this.builder.build(
      [
        authorizationParts(cfg.sponsor, undefined),
        ...(!includeConfig ? [referenceInput({ utxo: configUtxo, label: "config-ref" })] : []),
        ...spends,
        withdrawal.plutus({
          script: { code: this.scripts.withdrawScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([configRefData]) },
          amount: 0n,
        }),
        mint.plutus({
          script: { code: this.scripts.mintScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) },
          assets: burnAssets,
          label: "close",
        }),
        validity({ from }),
      ],
      { payer: this.payer() },
    );
  }
}
