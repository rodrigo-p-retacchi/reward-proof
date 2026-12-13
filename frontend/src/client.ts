import type { PreprodDeployment, QuorumInfo } from "./deployment.js";
import type { PendingDeploy } from "./pending-deploy.js";

export type Phase = "funded" | "proposed" | "vetoed";

export type Campaign = {
  id: string;
  sponsor: string;
  phase: Phase;
  rewardUnit: string;
  balance: bigint;
  root: string | null;
  disputeEnd: number | null;
  claimDeadline: number;
  vetoes: number;
  maxVetoes: number;
};

export type RewardRow = {
  index: number;
  address: string;
  pkh: string;
  skh: string;
  amount: bigint;
  claimed: boolean;
  weight?: bigint;
  slotsHeld?: bigint;
};

export type ActivityRow = { root?: string; txHash: string; time: number; label: string; signers?: string[] };

export type Operator = {
  kind: "key" | "script";
  hash: string;
  threshold: number | null;
  signers: number | null;
  quorumSigners?: string[];
  publishTx?: string;
  approvedBy?: string[];
};

export type BreakdownRow = {
  address: string;
  pkh: string;
  skh: string;
  minted: bigint;
  burned: bigint;
  transferredOut: bigint;
  transferredIn?: bigint;
  net: bigint;
  amount: bigint;
  eligible: boolean;
  folded?: boolean;
  weight?: bigint;
  slotsHeld?: bigint;
};

export type CampaignChoice = { id: string; label: string; pending?: boolean; txHash?: string };

export type CreateCampaignInput = {
  label: string;
  budget: bigint;
  disputeSec: number;
  durationSec: number;
  maxVetoes: number;
  attributionVersion: 1 | 2;
  minRewardPerLeaf: bigint;
  operatorMode: "quorum" | "key";
  operatorKey?: string;
  quorum?: QuorumInfo;
};

export type CreateCampaignResult = {
  campaignId: string;
  txHash: string;
  command: string;
  pending: PendingDeploy;
};

export type OpenDisputeView = {
  holderPkh: string;
  holderSkh: string;
  reasonHash: string;
  bond: bigint;
};

export type ShardedOverview = {
  shardCount: number;
  activeShards: number;
  disputeBond: bigint;
  maxDisputes: number;
  disputes: OpenDisputeView[];
};

export type Overview = {
  outputRef?: string;
  campaignUnit?: string;
  campaign: Campaign;
  operator: Operator;
  total: bigint | null;
  rewards: RewardRow[];
  historyStatus?: "complete" | "partial" | "unavailable";
  activity: ActivityRow[];
  contractAddress: string;
  sharded?: ShardedOverview;
  attribution: {
    lpUnit: string;
    eventHashes?: string[];
    includeTransfers?: boolean;
    events: number;
    fromSlot: number;
    toSlot: number;
    version?: 1 | 2;
    minRewardPerLeaf?: bigint;
    foldedCount?: number;
    breakdown?: BreakdownRow[];
  } | null;
  campaigns?: CampaignChoice[];
  pendingDeploys?: PendingDeploy[];
};

export type RootCheck = {
  published: string;
  recomputed: string;
  matches: boolean;
  leaves?: number;
  publishedLeaves?: number;
  publishedTotal?: bigint;
  computedTotal?: bigint;
  breakdown?: BreakdownRow[];
};

export type ClaimCheck = { label: string; passed: boolean; optional?: boolean };

export type ClaimEvidence = {
  rewardUnit?: string;
  txHash: string;
  campaignId: string;
  index: number;
  holder: string;
  amount: bigint;
  paid: bigint;
  receipt: string | null;
  blockHash: string;
  blockHeight: number;
  confirmations: number;
  time: number;
  checks: ClaimCheck[];
};

export type Reward = { index: number; amount: bigint; claimed: boolean } | null;

export type TxStage = "reading" | "signing" | "submitting" | "waiting" | "confirming";

export interface CampaignClient {
  connect(walletId: string): Promise<string>;
  disconnect(): void;
  selectCampaign?(campaignId: string): void;
  onProgress?: (message: string) => void;
  onStage?: (stage: TxStage, detail?: string) => void;
  getCampaign(): Promise<Campaign>;
  getOverview(onCampaign?: (campaign: Campaign) => void): Promise<Overview>;
  verifyClaim(txHash: string): Promise<ClaimEvidence>;
  getMyReward(): Promise<Reward>;
  verifyRoot(): Promise<RootCheck>;
  publishRoot?(cosigners: string[]): Promise<string>;
  confirmPublish?(hash: string, update: (n: number, blockTime?: number) => void): Promise<void>;
  confirmClaim?(hash: string, update: (n: number, blockTime?: number) => void): Promise<void>;
  createCampaign?(input: CreateCampaignInput): Promise<CreateCampaignResult>;
  loadSeedDeployment?(): Promise<PreprodDeployment>;
  openDispute?(reasonText: string): Promise<string>;
  resolveDispute?(disputeIndex: number, uphold: boolean, cosigners: string[]): Promise<string>;
  claim(): Promise<string>;
  veto(): Promise<string>;
  refund(): Promise<string>;
}

export const BLOCKFROST_BASE_PATH = "/blockfrost";

export function explorerAddressUrl(address: string): string {
  return `https://preprod.cardanoscan.io/address/${encodeURIComponent(address)}`;
}

export function explorerTxUrl(txHash: string): string {
  return `https://preprod.cardanoscan.io/transaction/${encodeURIComponent(txHash)}`;
}
