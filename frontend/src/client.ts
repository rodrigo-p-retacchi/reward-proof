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

export type Reward = { index: number; amount: bigint; claimed: boolean } | null;

export interface CampaignClient {
  connect(walletId: string): Promise<string>;
  getCampaign(): Promise<Campaign>;
  getMyReward(): Promise<Reward>;
  verifyRoot(): Promise<{ published: string; recomputed: string; matches: boolean }>;
  claim(): Promise<string>;
  veto(): Promise<string>;
  refund(): Promise<string>;
}

export const BLOCKFROST_BASE_PATH = "/blockfrost";

export function explorerTxUrl(txHash: string): string {
  return `https://preprod.cardanoscan.io/transaction/${txHash}`;
}
