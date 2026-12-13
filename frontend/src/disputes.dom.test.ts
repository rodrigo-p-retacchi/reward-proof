import { afterEach, describe, expect, it, vi } from "vitest";
import type { CampaignClient, Overview } from "./client.js";
import { mountDashboard } from "./dashboard.js";
import { addressOf } from "./overview.js";

const HOLDER_PKH = "10".repeat(28);
const HOLDER_SKH = "00".repeat(28);
const HOLDER_ADDR = addressOf({ pkh: HOLDER_PKH, skh: HOLDER_SKH }, 0);
const QUORUM_SIGNER_PKH = "a24cdb1b05a9da1d68456287adeec933316a853928212334899bfa44";
const QUORUM_SIGNER_ADDR = addressOf({ pkh: QUORUM_SIGNER_PKH, skh: HOLDER_SKH }, 0);
const REASON_HASH = "ab".repeat(32);

function makeOverview(disputes: NonNullable<Overview["sharded"]>["disputes"], now: number): Overview {
  return {
    campaign: {
      id: "cc".repeat(32),
      sponsor: "bb".repeat(28),
      phase: "proposed",
      rewardUnit: "lovelace",
      balance: 100_000_000n,
      root: "dd".repeat(32),
      disputeEnd: now + 60_000,
      claimDeadline: now + 3_600_000,
      vetoes: 0,
      maxVetoes: 2,
    },
    operator: {
      kind: "script",
      hash: "1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d",
      threshold: 2,
      signers: 3,
      quorumSigners: [QUORUM_SIGNER_PKH, "13".repeat(28), "43".repeat(28)],
    },
    total: 100_000_000n,
    rewards: [
      { index: 0, address: HOLDER_ADDR, pkh: HOLDER_PKH, skh: HOLDER_SKH, amount: 60_000_000n, claimed: false },
      { index: 1, address: QUORUM_SIGNER_ADDR, pkh: QUORUM_SIGNER_PKH, skh: HOLDER_SKH, amount: 40_000_000n, claimed: false },
    ],
    activity: [
      { txHash: "11".repeat(32), time: now - 120_000, label: "Campaign created and funded" },
      { txHash: "22".repeat(32), time: now - 60_000, label: "Root published", signers: [QUORUM_SIGNER_PKH, "13".repeat(28)] },
      ...(disputes.length > 0 ? [{ txHash: "33".repeat(32), time: now - 10_000, label: "Holder dispute opened" }] : []),
    ],
    outputRef: `${"22".repeat(32)}#0`,
    campaignUnit: "44".repeat(28) + "cc".repeat(32),
    contractAddress: "addr_test1sharded",
    attribution: null,
    sharded: {
      shardCount: 16,
      activeShards: 16,
      disputeBond: 5_000_000n,
      maxDisputes: 3,
      disputes,
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

describe("holder disputes and sharding dashboard UI", () => {
  it("shows shard info, lets an eligible holder open a dispute during the dispute window, and blocks claims while disputed", async () => {
    const start = 1_000_000;
    let clockNow = start;
    const openDispute = vi.fn<(reason: string) => Promise<string>>(async () => "44".repeat(32));
    let current = makeOverview([], start);

    const client: CampaignClient = {
      connect: async () => HOLDER_ADDR,
      disconnect: () => {},
      getCampaign: async () => current.campaign,
      getOverview: async () => current,
      getMyReward: async () => ({ index: 0, amount: 60_000_000n, claimed: false }),
      verifyRoot: async () => ({ published: "dd".repeat(32), recomputed: "dd".repeat(32), matches: true }),
      verifyClaim: async () => {
        throw new Error("unused");
      },
      claim: async () => "55".repeat(32),
      veto: async () => "66".repeat(32),
      refund: async () => "77".repeat(32),
      openDispute: async (reason) => {
        const hash = await openDispute(reason);
        clockNow = start + 120_000;
        current = makeOverview(
          [{ holderPkh: HOLDER_PKH, holderSkh: HOLDER_SKH, reasonHash: REASON_HASH, bond: 5_000_000n }],
          start,
        );
        return hash;
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const dash = mountDashboard(host, { client, now: () => clockNow, walletId: "lace" });
    await flush();
    await flush();

    expect(host.querySelector(".shard-info")!.textContent).toContain("16 of 16 shards still hold rewards");
    const reasonInput = host.querySelector<HTMLInputElement>('input[aria-label="Reason for dispute"]')!;
    const disputeBtn = [...host.querySelectorAll<HTMLButtonElement>(".dispute-open-wrap button")].find((b) =>
      b.textContent?.includes("Dispute the split"),
    )!;
    expect(disputeBtn.disabled).toBe(false);
    expect(disputeBtn.textContent).toContain("5.00 ADA bond");

    reasonInput.value = "LP balance mismatch on tx 0x1";
    disputeBtn.click();
    await flush();
    await flush();

    expect(openDispute).toHaveBeenCalledWith("LP balance mismatch on tx 0x1");
    expect(host.querySelector(".dispute-list")!.textContent).toContain("5.00 ADA bond");
    const claimBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent === "Claim reward",
    )!;
    expect(claimBtn.disabled).toBe(true);
    expect(host.textContent).toContain("Claims are paused while a holder dispute is open.");
    dash.stop();
  });

  it("lets a quorum signer uphold or reject an open dispute and shows resolution in activity", async () => {
    const now = 1_000_000;
    const resolveDispute = vi.fn<(idx: number, uphold: boolean, cosigners: string[]) => Promise<string>>(async () => "88".repeat(32));
    let current = makeOverview(
      [{ holderPkh: HOLDER_PKH, holderSkh: HOLDER_SKH, reasonHash: REASON_HASH, bond: 5_000_000n }],
      now,
    );

    const client: CampaignClient = {
      connect: async () => QUORUM_SIGNER_ADDR,
      disconnect: () => {},
      getCampaign: async () => current.campaign,
      getOverview: async () => current,
      getMyReward: async () => ({ index: 1, amount: 40_000_000n, claimed: false }),
      verifyRoot: async () => ({ published: "dd".repeat(32), recomputed: "dd".repeat(32), matches: true }),
      verifyClaim: async () => {
        throw new Error("unused");
      },
      claim: async () => "55".repeat(32),
      veto: async () => "66".repeat(32),
      refund: async () => "77".repeat(32),
      resolveDispute: async (idx, uphold, cosigners) => {
        const hash = await resolveDispute(idx, uphold, cosigners);
        current = {
          ...makeOverview([], now),
          activity: [
            ...current.activity,
            {
              txHash: hash,
              time: now,
              label: uphold ? "Dispute upheld (root replaced)" : "Dispute rejected (bond added to budget)",
              signers: [QUORUM_SIGNER_PKH, "13".repeat(28)],
            },
          ],
        };
        return hash;
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const dash = mountDashboard(host, { client, now: () => now, walletId: "lace" });
    await flush();
    await flush();

    const upholdBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Uphold"),
    )!;
    const rejectBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Reject"),
    )!;
    expect(upholdBtn).toBeDefined();
    expect(rejectBtn).toBeDefined();

    upholdBtn.click();
    await flush();
    await flush();

    expect(resolveDispute).toHaveBeenCalledWith(0, true, []);
    expect(host.querySelector(".activity")!.textContent).toContain("Dispute upheld (root replaced)");
    dash.stop();
  });
});
