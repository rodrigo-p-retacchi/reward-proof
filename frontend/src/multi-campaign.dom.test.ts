import { mConStr0, serializeData } from "@meshsdk/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { datumToData, receiptName, treeFor, type CampaignDatum } from "reward-proof-off-chain";

import { checkClaim, type ChainBlock, type ChainTx } from "./claim-check.js";
import type { ActivityRow, Campaign, CampaignClient, ClaimEvidence, Overview, Reward, RewardRow, RootCheck } from "./client.js";
import { mountDashboard } from "./dashboard.js";
import { addressOf } from "./overview.js";
import { settle } from "./testkit.js";

const ALICE = { pkh: "10".repeat(28), skh: "00".repeat(28) };
const BOB = { pkh: "11".repeat(28), skh: "57".repeat(28) };
const ALICE_ADDR = addressOf(ALICE, 0);
const BOB_ADDR = addressOf(BOB, 0);
const SPONSOR = "51".repeat(28);
const OPERATOR = "0b".repeat(28);
const SCRIPT_ADDR = "addr_test1scriptmulti";
const CAMPAIGN_POLICY = "ee".repeat(28);
const RECEIPT_POLICY = "dd".repeat(28);

const NOW = 2_000_000;
const ID_OPEN = "aa".repeat(32);
const ID_DISPUTE = "bb".repeat(32);
const ID_REFUNDED = "cc".repeat(32);
const TX_CLAIM_A = "a1".repeat(32);
const TX_SPENT_A = "a0".repeat(32);

vi.mock("./wallet.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wallet.js")>();
  return {
    ...original,
    listWallets: async () => [{ id: "lace", name: "Lace", icon: "" }],
    isWalletEnabled: async () => false,
  };
});

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.open = false;
  };
});

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

type FixtureCampaign = {
  id: string;
  label: string;
  campaign: Campaign;
  rewards: RewardRow[];
  activity: ActivityRow[];
  outputRef: string;
};

function makeRewards(amounts: [bigint, bigint], claimed: [boolean, boolean]): RewardRow[] {
  return [
    { index: 0, address: ALICE_ADDR, pkh: ALICE.pkh, skh: ALICE.skh, amount: amounts[0], claimed: claimed[0] },
    { index: 1, address: BOB_ADDR, pkh: BOB.pkh, skh: BOB.skh, amount: amounts[1], claimed: claimed[1] },
  ];
}

function makeRoot(rows: RewardRow[]): string {
  return treeFor(rows.map(({ index, pkh, skh, amount }) => ({ index, pkh, skh, amount }))).root;
}

function makeClaimTxFor(campaignId: string, rows: RewardRow[], spentTx: string): ChainTx {
  const root = makeRoot(rows);
  const totalAmount = rows.reduce((sum, r) => sum + r.amount, 0n);
  const nft = CAMPAIGN_POLICY + campaignId;
  const encodeDatum = (claimed: string) => {
    const datum: CampaignDatum = {
      campaignId,
      sponsor: { kind: "key", hash: SPONSOR },
      operator: { kind: "key", hash: OPERATOR },
      rewardPolicy: "",
      rewardName: "",
      reserve: 5_000_000n,
      disputeWindow: 60_000,
      minClaimWindow: 60_000,
      claimDeadline: NOW + 500_000,
      maxVetoes: 2,
      vetoes: 0,
      phase: { kind: "proposed", root, totalLeaves: rows.length, totalAmount, disputeEnd: NOW - 60_000 },
      claimed,
    };
    return serializeData(datumToData(datum));
  };
  const receipt = RECEIPT_POLICY + receiptName(campaignId, 0);
  return {
    inputs: [
      {
        address: SCRIPT_ADDR,
        amount: [{ unit: "lovelace", quantity: "105000000" }, { unit: nft, quantity: "1" }],
        inline_datum: encodeDatum("00"),
        tx_hash: spentTx,
        output_index: 0,
      },
    ],
    outputs: [
      {
        address: SCRIPT_ADDR,
        amount: [{ unit: "lovelace", quantity: "45000000" }, { unit: nft, quantity: "1" }],
        inline_datum: encodeDatum("80"),
        output_index: 0,
      },
      {
        address: ALICE_ADDR,
        amount: [{ unit: "lovelace", quantity: rows[0]!.amount.toString() }, { unit: receipt, quantity: "1" }],
        inline_datum: serializeData(mConStr0([spentTx, 0])),
        output_index: 1,
      },
    ],
  };
}

class MultiCampaignFixtureClient implements CampaignClient {
  readonly fixtures = new Map<string, FixtureCampaign>();
  readonly txs = new Map<string, ChainTx>();
  selectedId = ID_OPEN;
  connectedAddress: string | null = null;
  gate?: (campaignId: string) => Promise<void>;

  constructor() {
    const openRows = makeRewards([60_000_000n, 40_000_000n], [false, false]);
    const disputeRows = makeRewards([70_000_000n, 30_000_000n], [false, false]);
    const refundedRows = makeRewards([50_000_000n, 50_000_000n], [true, false]);

    this.fixtures.set(ID_OPEN, {
      id: ID_OPEN,
      label: "Campaign A · Claims open",
      campaign: {
        id: ID_OPEN,
        sponsor: SPONSOR,
        phase: "proposed",
        rewardUnit: "lovelace",
        balance: 100_000_000n,
        root: makeRoot(openRows),
        disputeEnd: NOW - 60_000,
        claimDeadline: NOW + 500_000,
        vetoes: 0,
        maxVetoes: 2,
      },
      rewards: openRows,
      activity: [{ txHash: TX_SPENT_A, time: NOW - 120_000, label: "Root published", root: makeRoot(openRows) }],
      outputRef: `${TX_SPENT_A}#0`,
    });

    this.fixtures.set(ID_DISPUTE, {
      id: ID_DISPUTE,
      label: "Campaign B · Dispute window",
      campaign: {
        id: ID_DISPUTE,
        sponsor: SPONSOR,
        phase: "proposed",
        rewardUnit: "lovelace",
        balance: 100_000_000n,
        root: makeRoot(disputeRows),
        disputeEnd: NOW + 120_000,
        claimDeadline: NOW + 600_000,
        vetoes: 0,
        maxVetoes: 2,
      },
      rewards: disputeRows,
      activity: [{ txHash: "b0".repeat(32), time: NOW - 10_000, label: "Root published", root: makeRoot(disputeRows) }],
      outputRef: `${"b0".repeat(32)}#0`,
    });

    this.fixtures.set(ID_REFUNDED, {
      id: ID_REFUNDED,
      label: "Campaign C · Refunded",
      campaign: {
        id: ID_REFUNDED,
        sponsor: SPONSOR,
        phase: "proposed",
        rewardUnit: "lovelace",
        balance: 0n,
        root: makeRoot(refundedRows),
        disputeEnd: NOW - 600_000,
        claimDeadline: NOW - 100_000,
        vetoes: 0,
        maxVetoes: 2,
      },
      rewards: refundedRows,
      activity: [
        { txHash: "c0".repeat(32), time: NOW - 700_000, label: "Root published", root: makeRoot(refundedRows) },
        { txHash: "c1".repeat(32), time: NOW - 50_000, label: "Refunded to the sponsor" },
      ],
      outputRef: `${"c1".repeat(32)}#0`,
    });

    this.txs.set(TX_CLAIM_A, makeClaimTxFor(ID_OPEN, openRows, TX_SPENT_A));
  }

  private active(): FixtureCampaign {
    return this.fixtures.get(this.selectedId) ?? this.fixtures.get(ID_OPEN)!;
  }

  selectCampaign(campaignId: string): void {
    if (this.fixtures.has(campaignId)) this.selectedId = campaignId;
  }

  async connect(): Promise<string> {
    this.connectedAddress = ALICE_ADDR;
    return ALICE_ADDR;
  }

  disconnect(): void {
    this.connectedAddress = null;
  }

  async getCampaign(): Promise<Campaign> {
    return { ...this.active().campaign };
  }

  async getOverview(): Promise<Overview> {
    const idAtStart = this.selectedId;
    if (this.gate) await this.gate(idAtStart);
    const entry = this.fixtures.get(idAtStart) ?? this.fixtures.get(ID_OPEN)!;
    const total = entry.rewards.reduce((sum, r) => sum + r.amount, 0n);
    return {
      outputRef: entry.outputRef,
      campaign: { ...entry.campaign },
      operator: { kind: "key", hash: OPERATOR, threshold: null, signers: null },
      total,
      rewards: entry.rewards.map((r) => ({ ...r })),
      historyStatus: "complete",
      activity: entry.activity.map((a) => ({ ...a })),
      contractAddress: SCRIPT_ADDR,
      attribution: null,
      campaigns: [...this.fixtures.values()].map((c) => ({ id: c.id, label: c.label })),
    };
  }

  async getMyReward(): Promise<Reward> {
    if (!this.connectedAddress) return null;
    const row = this.active().rewards.find((r) => r.address === this.connectedAddress);
    return row ? { index: row.index, amount: row.amount, claimed: row.claimed } : null;
  }

  async verifyRoot(): Promise<RootCheck> {
    const entry = this.active();
    const root = entry.campaign.root!;
    return { published: root, recomputed: root, matches: true, leaves: entry.rewards.length, publishedLeaves: entry.rewards.length };
  }

  async verifyClaim(txHash: string): Promise<ClaimEvidence> {
    const tx = this.txs.get(txHash.trim().toLowerCase());
    if (!tx) throw new Error("Transaction not found.");
    const entry = this.active();
    const block: ChainBlock = { hash: "ff".repeat(32), height: 200, time: NOW - 5_000, latestHeight: 205 };
    return checkClaim(txHash.trim().toLowerCase(), tx, block, {
      campaignId: entry.id,
      campaignAddress: SCRIPT_ADDR,
      campaignPolicy: CAMPAIGN_POLICY,
      receiptPolicy: RECEIPT_POLICY,
      rows: entry.rewards,
    });
  }

  async claim(): Promise<string> {
    const entry = this.active();
    const row = entry.rewards.find((r) => r.address === this.connectedAddress);
    if (!row || row.claimed) throw new Error("Nothing to claim.");
    row.claimed = true;
    entry.campaign = { ...entry.campaign, balance: entry.campaign.balance - row.amount };
    entry.outputRef = `${TX_CLAIM_A}#0`;
    entry.activity.push({ txHash: TX_CLAIM_A, time: NOW, label: `Reward claimed (leaf ${row.index})` });
    return TX_CLAIM_A;
  }

  async veto(): Promise<string> {
    return "e0".repeat(32);
  }

  async refund(): Promise<string> {
    return "f0".repeat(32);
  }
}

describe("multi-campaign lifecycle and isolation", () => {
  it("loads three distinct phases and preserves the selected campaign in the URL", async () => {
    const client = new MultiCampaignFixtureClient();
    const host = document.createElement("div");
    document.body.append(host);

    const dash = mountDashboard(host, { client, now: () => NOW });
    await settle();

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    expect([...select.options].map((o) => o.value)).toEqual([ID_OPEN, ID_DISPUTE, ID_REFUNDED]);
    expect(host.querySelector(".hero .pill")?.textContent).toBe("Claims open");

    select.value = ID_DISPUTE;
    select.dispatchEvent(new Event("change"));
    await settle();
    expect(host.querySelector(".hero .pill")?.textContent).toBe("Dispute window open");
    expect(new URLSearchParams(location.search).get("campaign")).toBe(ID_DISPUTE);

    select.value = ID_REFUNDED;
    select.dispatchEvent(new Event("change"));
    await settle();
    expect(host.querySelector(".hero .pill")?.textContent).toBe("Closed, refund available");
    expect(host.textContent).toContain("Refunded to the sponsor");
    expect(new URLSearchParams(location.search).get("campaign")).toBe(ID_REFUNDED);

    dash.stop();
    host.replaceChildren();

    const remount = mountDashboard(host, { client: new MultiCampaignFixtureClient(), now: () => NOW });
    await settle();
    expect(host.querySelector<HTMLSelectElement>(".campaign-select")!.value).toBe(ID_REFUNDED);
    expect(host.querySelector(".hero .pill")?.textContent).toBe("Closed, refund available");
    remount.stop();
  });

  it("ignores stale responses when switching campaigns mid-load", async () => {
    const client = new MultiCampaignFixtureClient();
    let releaseOpen!: () => void;
    const openDeferred = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    let gatedOnce = false;
    client.gate = async (id) => {
      if (id === ID_OPEN && !gatedOnce) {
        gatedOnce = true;
        await openDeferred;
      }
    };

    const host = document.createElement("div");
    document.body.append(host);
    const dash = mountDashboard(host, { client, now: () => NOW });

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    const opt = document.createElement("option");
    opt.value = ID_DISPUTE;
    opt.textContent = "Campaign B · Dispute window";
    select.append(opt);
    select.value = ID_DISPUTE;
    select.dispatchEvent(new Event("change"));
    await settle();

    expect(host.querySelector(".hero .pill")?.textContent).toBe("Dispute window open");

    releaseOpen();
    await settle();

    expect(host.querySelector(".hero .pill")?.textContent).toBe("Dispute window open");
    expect(host.querySelector<HTMLSelectElement>(".campaign-select")!.value).toBe(ID_DISPUTE);
    dash.stop();
  });

  it("claims in one campaign without altering the others", async () => {
    const client = new MultiCampaignFixtureClient();
    const host = document.createElement("div");
    document.body.append(host);

    const dash = mountDashboard(host, { client, now: () => NOW, walletId: "lace" });
    await settle();

    const claimBtn = host.querySelector<HTMLButtonElement>(".mine .action-btn")!;
    expect(claimBtn.disabled).toBe(false);
    claimBtn.click();
    await settle();

    expect(client.fixtures.get(ID_OPEN)!.campaign.balance).toBe(40_000_000n);
    expect(client.fixtures.get(ID_OPEN)!.rewards[0]!.claimed).toBe(true);
    expect(client.fixtures.get(ID_DISPUTE)!.campaign.balance).toBe(100_000_000n);
    expect(client.fixtures.get(ID_DISPUTE)!.rewards.every((r) => !r.claimed)).toBe(true);
    expect(client.fixtures.get(ID_REFUNDED)!.campaign.balance).toBe(0n);
    expect(client.fixtures.get(ID_REFUNDED)!.rewards.map((r) => r.claimed)).toEqual([true, false]);

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    select.value = ID_DISPUTE;
    select.dispatchEvent(new Event("change"));
    await settle();
    expect(host.querySelector(".big")?.textContent).toContain("100.00");
    expect(host.querySelector<HTMLButtonElement>(".mine .action-btn")!.disabled).toBe(true);
    dash.stop();
  });

  it("rejects verifying a claim from campaign A while campaign B is selected", async () => {
    const client = new MultiCampaignFixtureClient();
    const host = document.createElement("div");
    document.body.append(host);

    history.replaceState(null, "", `/?campaign=${ID_DISPUTE}`);
    const dash = mountDashboard(host, { client, now: () => NOW });
    await settle();

    const input = host.querySelector<HTMLInputElement>("input.field")!;
    const checkBtn = [...host.querySelectorAll<HTMLButtonElement>(".action-btn")].find((b) =>
      b.textContent?.includes("Check this claim"),
    )!;

    input.value = TX_CLAIM_A;
    checkBtn.click();
    await settle();

    expect(checkBtn.dataset.stage).toBe("failed");
    expect(host.textContent).toContain("does not spend this campaign");

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    select.value = ID_OPEN;
    select.dispatchEvent(new Event("change"));
    await settle();

    input.value = TX_CLAIM_A;
    input.dispatchEvent(new Event("input"));
    checkBtn.click();
    await settle();

    expect(checkBtn.dataset.stage).toBe("done");
    expect(host.textContent).toContain("Valid claim");
    dash.stop();
  });
});

describe("campaign card layout states", () => {
  it("puts the phase timeline first, labels the selector by name and phase, and never prints a full hash in the card", async () => {
    const client = new MultiCampaignFixtureClient();
    const host = document.createElement("div");
    document.body.append(host);

    const dash = mountDashboard(host, { client, now: () => NOW });
    await settle();

    const card = host.querySelector(".stats")!;
    expect(card.firstElementChild!.className).toBe("stats-phase");
    expect(card.firstElementChild!.querySelector(".steps [aria-current=step]")!.textContent).toBe("Claims open");
    expect(card.querySelector(".stats-amount .big")).not.toBeNull();
    expect(card.querySelector(".timers")).not.toBeNull();
    expect([...card.querySelectorAll(".budget-tile dt")].map((n) => n.textContent)).toEqual(["Claimed", "Unclaimed", "Refundable"]);
    expect(card.textContent).not.toContain(OPERATOR);
    expect(host.querySelector<HTMLElement>('[data-section="settings"] .hash-chip')!.dataset.hash).toBe(OPERATOR);

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    const selected = select.selectedOptions[0]!;
    expect(selected.textContent).toBe("Campaign A · Claims open");
    expect(selected.title).toBe(`Campaign id ${ID_OPEN}`);
    expect(select.textContent).not.toContain(ID_OPEN);

    const onChain = [...host.querySelectorAll<HTMLAnchorElement>(".hero a")].find((a) => a.textContent === "View on-chain campaign")!;
    expect(onChain.title).toBe(`Campaign output ${TX_SPENT_A}#0`);

    const row = host.querySelector(".hero .freshness-row")!;
    expect(row.textContent).toContain("Updated");
    expect(row.querySelector("button")!.textContent).toBe("Refresh");
    dash.stop();
  });
});
