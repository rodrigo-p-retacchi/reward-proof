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
};

export type ActivityRow = { txHash: string; time: number; label: string };

export type Overview = {
  campaign: Campaign;
  total: bigint | null;
  rewards: RewardRow[];
  activity: ActivityRow[];
  contractAddress: string;
  attribution: { lpUnit: string; events: number; fromSlot: number; toSlot: number } | null;
};

export type Reward = { index: number; amount: bigint; claimed: boolean } | null;

export interface CampaignClient {
  connect(walletId: string): Promise<string>;
  disconnect(): void;
  getCampaign(): Promise<Campaign>;
  getOverview(): Promise<Overview>;
  getMyReward(): Promise<Reward>;
  verifyRoot(): Promise<{ published: string; recomputed: string; matches: boolean }>;
  claim(): Promise<string>;
  veto(): Promise<string>;
  refund(): Promise<string>;
}

export const BLOCKFROST_BASE_PATH = "/blockfrost";

export function explorerAddressUrl(address: string): string {
  return `https://preprod.cardanoscan.io/address/${address}`;
}

export function explorerTxUrl(txHash: string): string {
  return `https://preprod.cardanoscan.io/transaction/${txHash}`;
}
