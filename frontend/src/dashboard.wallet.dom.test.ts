import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { recalledWallet, rememberWallet } from "./session.js";
import { buildWorld, settle, SHAPES, TIMES } from "./testkit.js";

const mockState = {
  wallets: [{ id: "lace", name: "Lace", icon: "" }],
  enabled: false,
};

vi.mock("./wallet.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wallet.js")>();
  return {
    ...original,
    listWallets: async () => mockState.wallets,
    isWalletEnabled: async () => mockState.enabled,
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
  mockState.enabled = false;
});

describe("wallet restore and connect resilience", () => {
  it("gates campaign actions before the first overview resolves", () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const dashboard = world.mount();
    const primary = world.host.querySelector<HTMLButtonElement>(".hero .primary-action")!;
    expect(primary.disabled || primary.textContent === "Connect wallet").toBe(true);
    expect(world.host.querySelector<HTMLButtonElement>(".mine .btn")!.hidden).toBe(true);
    expect(world.host.querySelector(".hero a")!.hasAttribute("href")).toBe(false);
    expect(world.host.querySelector(".big.skeleton")).not.toBeNull();
    dashboard.stop();
  });

  it("keeps a saved wallet but skips connect when it does not answer as enabled", async () => {
    rememberWallet(localStorage, "lace");
    mockState.enabled = false;
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const connectSpy = vi.spyOn(world.probe.client, "connect");

    const dash = world.mount();
    await settle();

    expect(connectSpy).not.toHaveBeenCalled();
    // A slow or still-syncing wallet must not be forgotten: the next load tries it again.
    expect(recalledWallet(localStorage)).toBe("lace");
    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("Connect wallet");
    dash.stop();
  });

  it("restores a saved wallet automatically when isEnabled is true", async () => {
    rememberWallet(localStorage, "lace");
    mockState.enabled = true;
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const connectSpy = vi.spyOn(world.probe.client, "connect");

    const dash = world.mount();
    await settle();

    expect(connectSpy).toHaveBeenCalledWith("lace");
    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).not.toBe("Connect wallet");
    dash.stop();
  });

  it("reports a timeout during automatic restore and clears the saved wallet", async () => {
    rememberWallet(localStorage, "lace");
    mockState.enabled = true;
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const message = "Lace did not respond. Open Lace, unlock it and try again.";
    vi.spyOn(world.probe.client, "connect").mockRejectedValueOnce(new Error(message));
    const dashboard = world.mount();
    await settle();
    expect(world.host.textContent).toContain(message);
    expect(world.host.querySelector<HTMLButtonElement>("#connect-button")!.disabled).toBe(false);
    expect(recalledWallet(localStorage)).toBeNull();
    dashboard.stop();
  });

  it("re-enables Connect and shows the timeout message if connect fails", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    vi.spyOn(world.probe.client, "connect").mockRejectedValueOnce(
      new Error("Lace did not respond. Open Lace, unlock it and try again."),
    );

    const dash = world.mount();
    await settle();

    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    btn.click();
    await settle();
    const laceChoice = [...world.host.querySelectorAll<HTMLButtonElement>("dialog .wallet-list button")].find(
      (b) => b.textContent === "Lace",
    )!;
    laceChoice.click();
    await settle();

    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("Connect wallet");
    expect(world.host.textContent).toContain("Lace did not respond. Open Lace, unlock it and try again.");
    dash.stop();
  });

  it("removes stale rewards and lets the section retry", async () => {
    const world = buildWorld("proposed","holder",SHAPES[0]!,TIMES[1]!);
    const dash = world.mount();
    await settle();
    vi.spyOn(world.probe.client,"getOverview").mockRejectedValueOnce(new Error("offline"));
    dash.refresh();
    await settle();
    expect(world.host.querySelector("tbody")?.children.length).toBe(0);
    world.host.querySelector<HTMLButtonElement>(".read-error button")!.click();
    await settle();
    expect(world.host.querySelector(".read-error")).toBeNull();
    dash.stop();
  });

  it("distinguishes a failed history read from an empty timeline", async () => {
    const world = buildWorld("proposed","holder",SHAPES[0]!,TIMES[1]!);
    const overview = await world.probe.client.getOverview();
    vi.spyOn(world.probe.client,"getOverview").mockResolvedValue({...overview, historyStatus:"unavailable"});
    const dashboard = world.mount();
    await settle();
    expect(world.host.querySelector(".activity")?.textContent).toContain("History unavailable, retry");
    dashboard.stop();
  });

  it("links every activity tx to Cardanoscan and shows who signed and who did not", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const s1 = "a24cdb1b05a9da1d68456287adeec933316a853928212334899bfa44";
    const s2 = "136ef10b19192c0499a3e507309a54f236ceefd12ee3a491e5161964";
    const s3 = "4332449e4d40d1c40230c20789e5f8b7093b9e0f78f670d442ee9135";
    const pubHash = "448c299997d3eb9c9ae1d5b1fa4fe6e4d8fc4372d1970012cdb8118f93f0ca17";
    const claimHash = "f917150168ab45009619236809a8d50b5a1e9da27b663396d9ce9da2a5fb7c81";
    const origOverview = world.probe.client.getOverview.bind(world.probe.client);
    vi.spyOn(world.probe.client, "getOverview").mockImplementation(async () => {
      const ov = await origOverview();
      return {
        ...ov,
        operator: { kind: "script", hash: "19".repeat(28), threshold: 2, signers: 3, quorumSigners: [s1, s2, s3], approvedBy: [s1, s2] },
        activity: [
          { txHash: pubHash, time: TIMES[1]! - 10_000, label: "Root published", signers: [s1, s2] },
          { txHash: claimHash, time: TIMES[1]!, label: "Reward claimed (leaf 1)" },
        ],
      };
    });

    const dash = world.mount();
    await settle();

    const items = [...world.host.querySelectorAll(".activity li")];
    expect(world.host.textContent).toContain("2 of 3 needed");
    expect(items).toHaveLength(2);
    const links = items.map((li) => li.querySelector<HTMLAnchorElement>("a.hash")!);
    expect(links.map((a) => a.href)).toEqual([
      `https://preprod.cardanoscan.io/transaction/${claimHash}`,
      `https://preprod.cardanoscan.io/transaction/${pubHash}`,
    ]);
    for (const a of links) {
      expect(a.target).toBe("_blank");
      expect(a.rel).toContain("noopener");
    }
    expect(items[1]!.textContent).toContain("Approved by S1 (a24cdb…fa44), S2 (136ef1…1964)");
    expect(items[1]!.textContent).toContain("S3 (433244…9135) did not sign");
    expect(items[1]!.querySelector("button.copy")?.textContent).toBe("Copy");
    dash.stop();
  });

  it("shows v2 LP x time column, inline bars, attribution label, and worked-out panel", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const origOverview = world.probe.client.getOverview.bind(world.probe.client);
    vi.spyOn(world.probe.client, "getOverview").mockImplementation(async () => {
      const ov = await origOverview();
      const rewards = ov.rewards.map((row, idx) => ({
        ...row,
        weight: idx === 0 ? 60_000n : 20_000n,
        slotsHeld: idx === 0 ? 100n : 50n,
      }));
      return {
        ...ov,
        rewards,
        attribution: {
          lpUnit: "aa".repeat(28) + "4c50",
          events: 3,
          fromSlot: 100,
          toSlot: 199,
          version: 2,
          breakdown: rewards.map((row, idx) => ({
            address: row.address,
            pkh: row.pkh,
            skh: row.skh,
            minted: idx === 0 ? 600n : 400n,
            burned: 0n,
            transferredOut: 0n,
            transferredIn: 0n,
            net: idx === 0 ? 600n : 400n,
            amount: row.amount,
            eligible: true,
            weight: row.weight,
            slotsHeld: row.slotsHeld,
          })),
        },
      };
    });

    const dash = world.mount();
    await settle();

    expect(world.host.textContent).toContain("Attribution v2: rewards weighted by LP held × time held");
    expect(world.host.textContent).toContain("LP × time");
    expect(world.host.querySelectorAll(".lp-bar").length).toBeGreaterThan(0);
    expect(world.host.textContent).toContain("How the split was computed");
    expect(world.host.querySelector(".lp-bar")?.getAttribute("aria-label")).toContain("eligible LP × time");
    expect(world.host.textContent).toContain("Check this split against the root");
    expect(world.host.textContent).toContain("60,000");
    expect(world.host.textContent).toContain("100 of 100 slots");
    dash.stop();
  });
});
