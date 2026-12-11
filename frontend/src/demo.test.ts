import { describe, expect, it } from "vitest";
import { demoCampaign } from "./client.mock.js";
import { campaignAt, createSample, SAMPLE_HOLDER, sampleRows } from "./demo.js";
import { paymentKeyHash } from "./wallet.js";
import { canClaim, canRefund, canVeto, statusOf, STEPS } from "./rules.js";

function setup() {
  let time = 0;
  const sample = createSample(1_000_000, () => time);
  return { ...sample, setTime: (value: number) => (time = value) };
}

describe("sample campaign", () => {
  it("has one stop per step, in time order", () => {
    const { stops } = setup();
    expect(stops.map((stop) => stop.label)).toEqual([...STEPS]);
    expect(stops.map((stop) => stop.at)).toEqual([...stops.map((stop) => stop.at)].sort((a, b) => a - b));
  });

  it("moves the status and the actions with the clock", async () => {
    const { client, stops, setTime } = setup();
    await client.connect("sample");
    const seen = [];
    for (const stop of stops) {
      setTime(stop.at);
      const { campaign } = await client.getOverview();
      seen.push({
        step: statusOf(campaign, stop.at).step,
        claim: canClaim(campaign, stop.at).allowed,
        veto: canVeto(campaign, stop.at).allowed,
        refund: canRefund(campaign, stop.at).allowed,
      });
    }
    expect(seen).toEqual([
      { step: 0, claim: false, veto: false, refund: false },
      { step: 2, claim: false, veto: true, refund: false },
      { step: 2, claim: false, veto: true, refund: false },
      { step: 3, claim: true, veto: false, refund: false },
      { step: 4, claim: false, veto: false, refund: true },
    ]);
  });

  it("hides the root and the rewards before they are published", async () => {
    const { client, timeline, setTime } = setup();
    setTime(timeline.funded);
    const overview = await client.getOverview();
    expect(overview.campaign.phase).toBe("funded");
    expect(overview.campaign.root).toBeNull();
    expect(overview.rewards).toEqual([]);
    await client.connect("sample");
    await expect(client.veto()).rejects.toThrow("No root has been published yet.");
  });

  it("connects as a holder who is also the sponsor", async () => {
    const { client } = setup();
    const address = await client.connect("sample");
    const key = paymentKeyHash(address);
    const rows = sampleRows();
    expect(key).toBe(rows[SAMPLE_HOLDER]!.pkh);
    expect((await client.getCampaign()).sponsor).toBe(key);
  });

  it("marks the reward as claimed after a claim", async () => {
    const { client, timeline, setTime } = setup();
    await client.connect("sample");
    setTime(timeline.disputeEnd);
    await client.claim();
    const { rewards } = await client.getOverview();
    expect(rewards.filter((row) => row.claimed).map((row) => row.index)).toEqual([SAMPLE_HOLDER]);
  });

  it("shows a vetoed root as the root published step", async () => {
    const { client, stops, setTime } = setup();
    await client.connect("sample");
    setTime(stops[2]!.at);
    await client.veto();
    const { campaign } = await client.getOverview();
    expect(statusOf(campaign, stops[2]!.at).step).toBe(1);
  });

  it("leaves other phases alone", () => {
    const { timeline } = setup();
    const vetoed = { ...demoCampaign(timeline.published), phase: "vetoed" as const };
    expect(campaignAt(vetoed, timeline, timeline.funded)).toBe(vetoed);
  });
});
