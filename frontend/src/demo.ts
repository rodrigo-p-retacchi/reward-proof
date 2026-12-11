import type { Campaign, CampaignClient, ClaimEvidence, Overview, Reward, RewardRow } from "./client.js";
import { MockCampaignClient, demoCampaign } from "./client.mock.js";
import { addressOf } from "./overview.js";
import { STEPS } from "./rules.js";

export type Timeline = { funded: number; published: number; disputeEnd: number; claimDeadline: number; end: number };

export type Stop = { label: (typeof STEPS)[number]; at: number };

export const SAMPLE_HOLDER = 3;

const PKHS = ["10".repeat(28), "11".repeat(27) + "12", "12".repeat(28), "13".repeat(28), "14".repeat(28)];

export function sampleRows(): RewardRow[] {
  return PKHS.map((pkh, index) => {
    const skh = index === SAMPLE_HOLDER ? "57".repeat(28) : "00".repeat(28);
    return { index, address: addressOf({ pkh, skh }, 0), pkh, skh, amount: 10_000_000n, claimed: false };
  });
}

export function timelineOf(campaign: Campaign, published: number): Timeline {
  const disputeEnd = campaign.disputeEnd ?? published;
  const gap = disputeEnd - published;
  return { funded: published - gap, published, disputeEnd, claimDeadline: campaign.claimDeadline, end: campaign.claimDeadline + gap };
}

export function stopsOf(timeline: Timeline): Stop[] {
  return [
    { label: "Funded", at: timeline.funded },
    { label: "Root published", at: timeline.published },
    { label: "Dispute window", at: Math.round((timeline.published + timeline.disputeEnd) / 2) },
    { label: "Claims open", at: timeline.disputeEnd },
    { label: "Settled", at: timeline.claimDeadline + 1_000 },
  ];
}

export function campaignAt(campaign: Campaign, timeline: Timeline, now: number): Campaign {
  if (campaign.phase !== "proposed" || now >= timeline.published) return campaign;
  return { ...campaign, phase: "funded", root: null, disputeEnd: null };
}

export class SampleClient implements CampaignClient {
  private readonly inner: MockCampaignClient;
  private readonly timeline: Timeline;
  private readonly now: () => number;

  constructor(campaign: Campaign, rows: RewardRow[], timeline: Timeline, now: () => number) {
    const holder = rows[SAMPLE_HOLDER]!;
    this.timeline = timeline;
    this.now = now;
    this.inner = new MockCampaignClient({
      campaign,
      rows,
      rewardFor: (address) => (address === holder.address ? { index: holder.index, amount: holder.amount } : null),
      connector: async () => holder.address,
      now,
    });
  }

  connect(walletId: string): Promise<string> {
    return this.inner.connect(walletId);
  }

  disconnect(): void {
    this.inner.disconnect();
  }

  async getCampaign(): Promise<Campaign> {
    return campaignAt(await this.inner.getCampaign(), this.timeline, this.now());
  }

  async getOverview(): Promise<Overview> {
    const overview = await this.inner.getOverview();
    const campaign = campaignAt(overview.campaign, this.timeline, this.now());
    return { ...overview, campaign, rewards: campaign.root === null ? [] : overview.rewards };
  }

  verifyClaim(txHash: string): Promise<ClaimEvidence> {
    return this.inner.verifyClaim(txHash);
  }

  getMyReward(): Promise<Reward> {
    return this.inner.getMyReward();
  }

  async verifyRoot(): Promise<{ published: string; recomputed: string; matches: boolean }> {
    this.requirePublished();
    return this.inner.verifyRoot();
  }

  async claim(): Promise<string> {
    this.requirePublished();
    return this.inner.claim();
  }

  async veto(): Promise<string> {
    this.requirePublished();
    return this.inner.veto();
  }

  refund(): Promise<string> {
    return this.inner.refund();
  }

  private requirePublished(): void {
    if (this.now() < this.timeline.published) throw new Error("No root has been published yet.");
  }
}

export function createSample(published: number, now: () => number): { client: SampleClient; timeline: Timeline; stops: Stop[] } {
  const rows = sampleRows();
  const campaign = { ...demoCampaign(published), sponsor: rows[SAMPLE_HOLDER]!.pkh };
  const timeline = timelineOf(campaign, published);
  return { client: new SampleClient(campaign, rows, timeline, now), timeline, stops: stopsOf(timeline) };
}
