import { describe, expect, it } from "vitest";
import { MockCampaignClient, demoCampaign } from "./client.mock.js";

function setup(start = 0) {
  let now = start;
  const campaign = { ...demoCampaign(0), balance: 30n, disputeEnd: 100, claimDeadline: 200 };
  const client = new MockCampaignClient({
    campaign,
    rewardFor: (address) => (address === "addr_test1alice" ? { index: 3, amount: 10n } : null),
    connector: async (walletId) => `addr_test1${walletId}`,
    now: () => now,
  });
  return { client, setNow: (value: number) => (now = value) };
}

describe("MockCampaignClient", () => {
  it("connects through the connector and returns the reward of that address", async () => {
    const { client } = setup();
    await expect(client.getMyReward()).rejects.toThrow("Connect a wallet first.");
    expect(await client.connect("alice")).toBe("addr_test1alice");
    expect(await client.getMyReward()).toEqual({ index: 3, amount: 10n, claimed: false });
  });

  it("returns null for an address with no reward", async () => {
    const { client } = setup();
    await client.connect("bob");
    expect(await client.getMyReward()).toBeNull();
  });

  it("claims once, after the dispute window, and lowers the balance", async () => {
    const { client, setNow } = setup();
    await client.connect("alice");
    await expect(client.claim()).rejects.toThrow("dispute window");
    setNow(150);
    expect(await client.claim()).toMatch(/^[0-9a-f]{64}$/);
    expect((await client.getMyReward())?.claimed).toBe(true);
    expect((await client.getCampaign()).balance).toBe(20n);
    await expect(client.claim()).rejects.toThrow("already been claimed");
  });

  it("vetoes during the dispute window and clears the root", async () => {
    const { client, setNow } = setup(50);
    await client.connect("sponsor");
    await client.veto();
    const campaign = await client.getCampaign();
    expect(campaign).toMatchObject({ phase: "vetoed", root: null, disputeEnd: null, vetoes: 1 });
    await expect(client.veto()).rejects.toThrow();
    await expect(client.verifyRoot()).rejects.toThrow("No root");
    setNow(150);
    await expect(client.claim()).rejects.toThrow();
  });

  it("refunds after the deadline only once", async () => {
    const { client, setNow } = setup(150);
    await client.connect("sponsor");
    await expect(client.refund()).rejects.toThrow("after the claim deadline");
    setNow(201);
    await client.refund();
    expect((await client.getCampaign()).balance).toBe(0n);
    await expect(client.refund()).rejects.toThrow("nothing left");
  });

  it("reports whether the recomputed root matches", async () => {
    const { client } = setup();
    expect((await client.verifyRoot()).matches).toBe(true);
    const tampered = new MockCampaignClient({ campaign: demoCampaign(0), recomputedRoot: "00".repeat(32) });
    expect((await tampered.verifyRoot()).matches).toBe(false);
  });
});
