import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  applyParamsToScript,
  type BuiltTx,
  deserializeAddress,
  deserializeDatum,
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
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  type Data,
} from "@meshsdk/core";
import {
  authorizationParts,
  credentialToData,
  nftNameFromRef,
  slotStart,
  type Credential,
} from "@contracts-library/meshjs";

import {
  type CampaignProvider,
  findSettingsUtxo,
  getBundledValidators,
  LANGUAGE_VERSION,
  type SettingsRef,
} from "./contract.js";
import { buildTree, type Leaf as TreeLeaf } from "./merkle.js";
import { quorumParts, type QuorumApproval } from "./quorum.js";
import { chainTime } from "./settings.js";

export const NO_STAKE = "00".repeat(28);
export const DEFAULT_TTL_MS = 60_000;
export const MAX_LEAVES = 16384;

export function receiptName(campaignId: string, index: number): string {
  const suffix = new Uint8Array(8);
  new DataView(suffix.buffer).setBigUint64(0, BigInt(index));
  const id = hexToBytes(campaignId);
  const data = new Uint8Array(id.length + suffix.length);
  data.set(id);
  data.set(suffix, id.length);
  return bytesToHex(blake2b(data, { dkLen: 28 }));
}

export type Phase =
  | { kind: "funded" }
  | {
      kind: "proposed";
      root: string;
      totalLeaves: number;
      totalAmount: bigint;
      disputeEnd: number;
    }
  | { kind: "vetoed" };

export type CampaignDatum = {
  campaignId: string;
  sponsor: Credential;
  operator: Credential;
  rewardPolicy: string;
  rewardName: string;
  reserve: bigint;
  disputeWindow: number;
  minClaimWindow: number;
  claimDeadline: number;
  maxVetoes: number;
  vetoes: number;
  phase: Phase;
  claimed: string;
};

export type CampaignTerms = {
  budget: bigint;
  reserve: bigint;
  rewardPolicy?: string;
  rewardName?: string;
  disputeWindow: number;
  minClaimWindow: number;
  claimDeadline: number;
  maxVetoes: number;
  operator?: Credential;
};

export type RewardLeaf = TreeLeaf;

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
};

export function bitmapEmpty(totalLeaves: number): string {
  return "00".repeat(Math.ceil(totalLeaves / 8));
}

export function bitmapIsSet(bitmap: string, index: number): boolean {
  const byte = parseInt(bitmap.slice((index >> 3) * 2, (index >> 3) * 2 + 2), 16);
  return ((byte >> (7 - (index % 8))) & 1) === 1;
}

export function bitmapSet(bitmap: string, index: number): string {
  const position = index >> 3;
  const byte = parseInt(bitmap.slice(position * 2, position * 2 + 2), 16) | (1 << (7 - (index % 8)));
  return (
    bitmap.slice(0, position * 2) +
    byte.toString(16).padStart(2, "0") +
    bitmap.slice(position * 2 + 2)
  );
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

export function datumToData(d: CampaignDatum): Data {
  return mConStr0([
    d.campaignId,
    credentialToData(d.sponsor),
    credentialToData(d.operator),
    d.rewardPolicy,
    d.rewardName,
    d.reserve,
    d.disputeWindow,
    d.minClaimWindow,
    d.claimDeadline,
    d.maxVetoes,
    d.vetoes,
    phaseToData(d.phase),
    d.claimed,
  ]);
}

function bytesOf(value: PlutusJson | undefined): string {
  if (value?.bytes === undefined) throw new Error("Campaign datum: expected bytes");
  return value.bytes;
}

function intOf(value: PlutusJson | undefined): bigint {
  if (value?.int === undefined) throw new Error("Campaign datum: expected an integer");
  return BigInt(value.int);
}

function constrOf(value: PlutusJson | undefined): number {
  const index = value?.constructor;
  if (typeof index !== "number" && typeof index !== "bigint") {
    throw new Error("Campaign datum: expected a constructor");
  }
  return Number(index);
}

function credentialOf(value: PlutusJson | undefined): Credential {
  const hash = bytesOf(value?.fields?.[0]);
  return constrOf(value) === 0 ? { kind: "key", hash } : { kind: "script", hash };
}

function phaseOf(value: PlutusJson | undefined): Phase {
  switch (constrOf(value)) {
    case 0:
      return { kind: "funded" };
    case 1: {
      const f = value?.fields ?? [];
      return {
        kind: "proposed",
        root: bytesOf(f[0]),
        totalLeaves: Number(intOf(f[1])),
        totalAmount: intOf(f[2]),
        disputeEnd: Number(intOf(f[3])),
      };
    }
    case 2:
      return { kind: "vetoed" };
    default:
      throw new Error("Campaign datum: unknown phase");
  }
}

export function decodeDatum(datumCbor: string): CampaignDatum {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const f = json.fields ?? [];
  if (f.length !== 13) throw new Error("Not a campaign datum");
  return {
    campaignId: bytesOf(f[0]),
    sponsor: credentialOf(f[1]),
    operator: credentialOf(f[2]),
    rewardPolicy: bytesOf(f[3]),
    rewardName: bytesOf(f[4]),
    reserve: intOf(f[5]),
    disputeWindow: Number(intOf(f[6])),
    minClaimWindow: Number(intOf(f[7])),
    claimDeadline: Number(intOf(f[8])),
    maxVetoes: Number(intOf(f[9])),
    vetoes: Number(intOf(f[10])),
    phase: phaseOf(f[11]),
    claimed: bytesOf(f[12]),
  };
}

export function rewardUnit(datum: Pick<CampaignDatum, "rewardPolicy" | "rewardName">): string {
  return datum.rewardPolicy === "" ? "lovelace" : datum.rewardPolicy + datum.rewardName;
}

export function quantityOf(utxo: UTxO, unit: string): bigint {
  return utxo.output.amount
    .filter((a) => a.unit === unit)
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}

export function claimable(datum: CampaignDatum, utxo: UTxO): bigint {
  return datum.rewardPolicy === ""
    ? quantityOf(utxo, "lovelace") - datum.reserve
    : quantityOf(utxo, rewardUnit(datum));
}

export function treeFor(leaves: RewardLeaf[]) {
  return buildTree(leaves);
}

export type CampaignInput = {
  provider: CampaignProvider;
  network: NetworkInput;
  wallet?: TxWallet;
  settings: SettingsRef;
  ttlMs?: number;
};

export type CampaignScripts = {
  receiptScript: string;
  receiptPolicyId: string;
  mintScript: string;
  spendScript: string;
  policyId: string;
  address: string;
};

export class CampaignContract {
  private readonly input: CampaignInput;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly ttl: number;
  readonly scripts: CampaignScripts;

  constructor(input: CampaignInput) {
    this.input = input;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.ttl = input.ttlMs ?? DEFAULT_TTL_MS;
    const validators = getBundledValidators();
    const params = [input.settings.policyId, input.settings.tokenName];
    const mintScript = applyParamsToScript(validators.mint, params);
    const spendScript = applyParamsToScript(validators.spend, params);
    const policyId = resolveScriptHash(mintScript, LANGUAGE_VERSION);
    if (policyId !== resolveScriptHash(spendScript, LANGUAGE_VERSION)) {
      throw new Error("campaign mint and spend scripts have different hashes");
    }
    const receiptScript = applyParamsToScript(validators.receipt, [policyId]);
    this.scripts = {
      receiptScript,
      receiptPolicyId: resolveScriptHash(receiptScript, LANGUAGE_VERSION),
      mintScript,
      spendScript,
      policyId,
      address: this.builder.scriptAddress({ code: spendScript, version: LANGUAGE_VERSION }),
    };
  }

  private mintPart(label: string, redeemer: Data, quantity: bigint, name: string) {
    return mint.plutus({
      script: { code: this.scripts.mintScript, version: LANGUAGE_VERSION },
      redeemer: { data: redeemer },
      assets: { [name]: quantity },
      label,
    });
  }

  private spendPart(utxo: UTxO, redeemer: (out: (label: string) => number) => Data) {
    return spend.plutus({
      utxo,
      script: { code: this.scripts.spendScript, version: LANGUAGE_VERSION },
      redeemer: { data: (tx) => redeemer((label) => tx.output(label)) },
      label: "campaign",
    });
  }

  private payer(): TxWallet {
    if (this.input.wallet === undefined) throw new Error("Connect a wallet to build transactions.");
    return this.input.wallet;
  }

  private alignUp(time: number): number {
    const start = slotStart(this.builder, time);
    return start >= time ? start : this.builder.timeAt(this.builder.slotAt(time) + 1);
  }

  private async settingsPart() {
    const utxo = await findSettingsUtxo(this.input.provider, this.input.settings);
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.input.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    return referenceInput({ utxo, label: "settings" });
  }

  private continuation(utxo: UTxO, datum: CampaignDatum, taken = 0n) {
    const unit = rewardUnit(datum);
    const amount = utxo.output.amount.map((a) =>
      a.unit === unit ? { unit: a.unit, quantity: (BigInt(a.quantity) - taken).toString() } : a,
    );
    return output({
      label: "campaign",
      address: this.scripts.address,
      value: amount,
      datum: { type: "inline", data: datumToData(datum) },
    });
  }

  async fetchCampaign(
    campaignId: string,
  ): Promise<{ utxo: UTxO; datum: CampaignDatum } | undefined> {
    const utxos = await this.input.provider.fetchAddressUTxOs(
      this.scripts.address,
      this.scripts.policyId + campaignId,
    );
    const utxo = utxos.find((u) => u.output.plutusData !== undefined);
    if (utxo === undefined) return undefined;
    return { utxo, datum: decodeDatum(utxo.output.plutusData!) };
  }

  async create(
    terms: CampaignTerms,
  ): Promise<{ built: BuiltTx; campaignId: string; unit: string }> {
    const { utxos, changeAddress } = await this.builder.readPayer(this.payer());
    const seed = utxos[0];
    if (seed === undefined) throw new Error("No UTxOs found in wallet");
    const keyHash = paymentKeyHash(changeAddress);
    const sponsor: Credential = { kind: "key", hash: keyHash };
    const operator = terms.operator ?? sponsor;
    const campaignId = nftNameFromRef({ txHash: seed.txHash, outputIndex: seed.outputIndex });
    const rewardPolicy = terms.rewardPolicy ?? "";
    const rewardName = terms.rewardName ?? "";
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, now + this.ttl);
    if (terms.claimDeadline < until + terms.disputeWindow + terms.minClaimWindow) {
      throw new Error("claimDeadline is too close: it must leave the dispute window and the minimum claim window");
    }
    const datum: CampaignDatum = {
      campaignId,
      sponsor,
      operator,
      rewardPolicy,
      rewardName,
      reserve: terms.reserve,
      disputeWindow: terms.disputeWindow,
      minClaimWindow: terms.minClaimWindow,
      claimDeadline: terms.claimDeadline,
      maxVetoes: terms.maxVetoes,
      vetoes: 0,
      phase: { kind: "funded" },
      claimed: "",
    };
    const nft = this.scripts.policyId + campaignId;
    const value =
      rewardPolicy === ""
        ? { lovelace: terms.reserve + terms.budget, [nft]: 1n }
        : { lovelace: terms.reserve, [rewardPolicy + rewardName]: terms.budget, [nft]: 1n };
    const built = await this.builder.build(
      [
        authorizationParts(sponsor, undefined),
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: { code: this.scripts.mintScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) =>
              mConStr0([mConStr0([seed.txHash, seed.outputIndex]), tx.output("campaign")]),
          },
          assets: { [campaignId]: 1n },
        }),
        output({
          label: "campaign",
          address: this.scripts.address,
          value,
          datum: { type: "inline", data: datumToData(datum) },
        }),
        await this.settingsPart(),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
    return { built, campaignId, unit: nft };
  }

  async publishRoot(
    utxo: UTxO,
    root: { root: string; totalLeaves: number; totalAmount: bigint },
    approval?: QuorumApproval,
  ): Promise<{ built: BuiltTx; disputeEnd: number }> {
    const datum = decodeDatum(utxo.output.plutusData!);
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, now + this.ttl);
    const disputeEnd = until + datum.disputeWindow;
    const next: CampaignDatum = {
      ...datum,
      phase: {
        kind: "proposed",
        root: root.root,
        totalLeaves: root.totalLeaves,
        totalAmount: root.totalAmount,
        disputeEnd,
      },
      claimed: bitmapEmpty(root.totalLeaves),
    };
    const built = await this.builder.build(
      [
        approval ? quorumParts(datum.operator, approval) : authorizationParts(datum.operator, undefined),
        this.spendPart(utxo, (out) =>
          mConStr0([root.root, root.totalLeaves, root.totalAmount, out("campaign")]),
        ),
        this.continuation(utxo, next),
        await this.settingsPart(),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
    return { built, disputeEnd };
  }

  async veto(utxo: UTxO): Promise<BuiltTx> {
    const datum = decodeDatum(utxo.output.plutusData!);
    if (datum.phase.kind !== "proposed") throw new Error("Nothing to veto: no root is proposed");
    const now = await chainTime(this.input.provider);
    const until = slotStart(this.builder, Math.min(now + this.ttl, datum.phase.disputeEnd));
    const next: CampaignDatum = {
      ...datum,
      phase: { kind: "vetoed" },
      vetoes: datum.vetoes + 1,
      claimed: "",
    };
    return this.builder.build(
      [
        authorizationParts(datum.sponsor, undefined),
        this.spendPart(utxo, (out) => mConStr1([out("campaign")])),
        this.continuation(utxo, next),
        validity({ until }),
      ],
      { payer: this.payer() },
    );
  }

  claimFrom(datum: CampaignDatum, now: number): number {
    if (datum.phase.kind !== "proposed") throw new Error("No root is published");
    return this.alignUp(Math.max(datum.phase.disputeEnd, now));
  }

  async claim(utxo: UTxO, leaf: RewardLeaf, proof: string[]): Promise<BuiltTx> {
    const datum = decodeDatum(utxo.output.plutusData!);
    if (datum.phase.kind !== "proposed") throw new Error("No root is published");
    if (bitmapIsSet(datum.claimed, leaf.index)) throw new Error("Reward already claimed");
    const now = await chainTime(this.input.provider);
    const from = this.claimFrom(datum, now);
    const until = slotStart(this.builder, Math.min(from + this.ttl, datum.claimDeadline));
    if (until <= from) throw new Error("The claim window is closed");
    const next: CampaignDatum = { ...datum, claimed: bitmapSet(datum.claimed, leaf.index) };
    const unit = rewardUnit(datum);
    const payTo = serializeAddressObj(
      pubKeyAddress(leaf.pkh, leaf.skh === NO_STAKE ? undefined : leaf.skh),
      this.networkId,
    );
    const name = receiptName(datum.campaignId, leaf.index);
    const receipt = this.scripts.receiptPolicyId + name;
    const paid =
      unit === "lovelace"
        ? { lovelace: leaf.amount, [receipt]: 1n }
        : { lovelace: 2_000_000n, [unit]: leaf.amount, [receipt]: 1n };
    return this.builder.build(
      [
        this.spendPart(utxo, (out) =>
          mConStr2([
            leaf.index,
            leaf.pkh,
            leaf.skh,
            leaf.amount,
            proof,
            out("campaign"),
            out("pay"),
          ]),
        ),
        this.continuation(utxo, next, leaf.amount),
        mint.plutus({
          script: { code: this.scripts.receiptScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [name]: 1n },
          label: "receipt",
        }),
        output({
          label: "pay",
          address: payTo,
          value: paid,
          datum: {
            type: "inline",
            data: mConStr0([utxo.input.txHash, utxo.input.outputIndex]),
          },
        }),
        validity({ from, until }),
      ],
      { payer: this.payer() },
    );
  }

  async refund(utxo: UTxO): Promise<BuiltTx> {
    const datum = decodeDatum(utxo.output.plutusData!);
    const now = await chainTime(this.input.provider);
    const from = this.alignUp(Math.max(datum.claimDeadline + 1, now));
    return this.builder.build(
      [
        authorizationParts(datum.sponsor, undefined),
        this.spendPart(utxo, () => mConStr3([])),
        this.mintPart("close", mConStr1([]), -1n, datum.campaignId),
        validity({ from }),
      ],
      { payer: this.payer() },
    );
  }
}

function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
  return pubKeyHash;
}
