import type { Campaign, CampaignClient, ClaimEvidence, Overview, Reward, RewardRow } from "./client.js";
import { canClaim, canRefund, canVeto, type Availability } from "./rules.js";

type RewardEntry = { index: number; amount: bigint; claimed: boolean };

export type MockOptions = {
  campaign: Campaign;
  rows?: RewardRow[];
  rewardFor?: (address: string) => { index: number; amount: bigint } | null;
  recomputedRoot?: string;
  connector?: (walletId: string) => Promise<string>;
  now?: () => number;
  latencyMs?: number;
};

export class MockCampaignClient implements CampaignClient {
  private campaign: Campaign;
  private address: string | null = null;
  private readonly rewards = new Map<string, RewardEntry>();
  private readonly options: MockOptions;
  private txCount = 0;

  constructor(options: MockOptions) {
    this.options = options;
    this.campaign = { ...options.campaign };
  }

  async connect(walletId: string): Promise<string> {
    await this.delay();
    const connector = this.options.connector ?? (async (id: string) => `addr_test1mock${id}`);
    this.address = await connector(walletId);
    return this.address;
  }

  disconnect(): void {
    this.address = null;
  }

  async getCampaign(): Promise<Campaign> {
    await this.delay();
    return { ...this.campaign };
  }

  async getOverview(): Promise<Overview> {
    await this.delay();
    return {
      campaign: { ...this.campaign },
      operator: { kind: "key", hash: this.campaign.sponsor, threshold: null, signers: null },
      total: this.options.rows?.reduce((sum, row) => sum + row.amount, 0n) ?? null,
      rewards: (this.options.rows ?? []).map((row) => ({ ...row, claimed: row.claimed || this.isClaimed(row.index) })),
      activity: [],
      contractAddress: "addr_test1mock",
      attribution: null,
    };
  }

  async verifyClaim(txHash: string): Promise<ClaimEvidence> {
    await this.delay();
    const row = this.options.rows?.find((item) => item.claimed);
    if (!row) throw new Error("This transaction does not record a claim.");
    return {
      txHash,
      campaignId: this.campaign.id,
      index: row.index,
      holder: row.address,
      amount: row.amount,
      paid: row.amount,
      receipt: null,
      blockHash: "00".repeat(32),
      blockHeight: 1,
      confirmations: 1,
      time: this.now(),
      checks: [{ label: "Sample check", passed: true }],
    };
  }

  async getMyReward(): Promise<Reward> {
    await this.delay();
    const entry = this.rewardEntry();
    return entry ? { ...entry } : null;
  }

  async verifyRoot(): Promise<{ published: string; recomputed: string; matches: boolean }> {
    await this.delay();
    const published = this.campaign.root;
    if (published === null) throw new Error("No root has been published for this campaign.");
    const recomputed = this.options.recomputedRoot ?? published;
    return { published, recomputed, matches: recomputed === published };
  }

  async claim(): Promise<string> {
    await this.delay();
    this.ensure(canClaim(this.campaign, this.now()));
    const entry = this.rewardEntry();
    if (!entry) throw new Error("This wallet has no reward in this campaign.");
    if (entry.claimed) throw new Error("This reward has already been claimed.");
    if (this.campaign.balance < entry.amount) throw new Error("The campaign balance cannot cover this reward.");
    entry.claimed = true;
    this.campaign = { ...this.campaign, balance: this.campaign.balance - entry.amount };
    return this.nextTxHash();
  }

  async veto(): Promise<string> {
    await this.delay();
    this.requireWallet();
    this.ensure(canVeto(this.campaign, this.now()));
    this.campaign = {
      ...this.campaign,
      phase: "vetoed",
      root: null,
      disputeEnd: null,
      vetoes: this.campaign.vetoes + 1,
    };
    return this.nextTxHash();
  }

  async refund(): Promise<string> {
    await this.delay();
    this.requireWallet();
    this.ensure(canRefund(this.campaign, this.now()));
    if (this.campaign.balance === 0n) throw new Error("There is nothing left to refund.");
    this.campaign = { ...this.campaign, balance: 0n };
    return this.nextTxHash();
  }

  private rewardEntry(): RewardEntry | null {
    const address = this.requireWallet();
    const existing = this.rewards.get(address);
    if (existing) return existing;
    const found = this.options.rewardFor?.(address) ?? null;
    if (!found) return null;
    const entry = { ...found, claimed: false };
    this.rewards.set(address, entry);
    return entry;
  }

  private isClaimed(index: number): boolean {
    return [...this.rewards.values()].some((entry) => entry.index === index && entry.claimed);
  }

  private requireWallet(): string {
    if (this.address === null) throw new Error("Connect a wallet first.");
    return this.address;
  }

  private ensure(availability: Availability): void {
    if (!availability.allowed) throw new Error(availability.reason);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private nextTxHash(): string {
    this.txCount += 1;
    return this.txCount.toString(16).padStart(64, "0");
  }

  private delay(): Promise<void> {
    const ms = this.options.latencyMs ?? 0;
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  }
}

export function demoCampaign(now: number): Campaign {
  return {
    id: "demo",
    sponsor: "00".repeat(28),
    phase: "proposed",
    rewardUnit: "lovelace",
    balance: 50_000_000n,
    root: "9b28094f3fe19f2449d75141b279eaf9e7f407bab8dfb482bab2334888a5bc35",
    disputeEnd: now + 60_000,
    claimDeadline: now + 300_000,
    vetoes: 0,
    maxVetoes: 2,
  };
}
