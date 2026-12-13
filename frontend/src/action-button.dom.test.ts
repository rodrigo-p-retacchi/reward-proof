import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { actionButton } from "./action-button.js";
import { el } from "./dom.js";
import { buildWorld, settle, SHAPES, TIMES } from "./testkit.js";

const mockWallets = [
  { id: "lace", name: "Lace", icon: "" },
  { id: "eternl", name: "Eternl", icon: "" },
];

vi.mock("./wallet.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wallet.js")>();
  return {
    ...original,
    listWallets: async () => mockWallets,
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
  vi.restoreAllMocks();
});

describe("actionButton", () => {
  it("gives keyboard focus back to the button when the action ends", async () => {
    const btn = el("button", { className: "btn", textContent: "Claim reward" });
    document.body.append(btn);
    const control = actionButton(btn);
    btn.focus();
    btn.click();
    control.set("signing");
    // Browsers drop focus from a disabled button; simulate focus landing on the page.
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    other.remove();
    expect(document.activeElement).not.toBe(btn);
    control.set("failed");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(btn);
    btn.remove();
  });

  it("exposes accessible live status, tracks real stages, and recovers on failure", () => {
    const btn = el("button", { className: "btn", textContent: "Claim reward" });
    const control = actionButton(btn);

    expect(btn.textContent).toBe("Claim reward");
    expect(btn.dataset.stage).toBe("ready");
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-busy")).toBe("false");

    const labelNode = btn.querySelector(".action-label")!;
    const meterNode = btn.querySelector<HTMLElement>(".action-meter")!;
    expect(labelNode.getAttribute("aria-live")).toBe("polite");
    expect(labelNode.getAttribute("aria-atomic")).toBe("true");
    expect(meterNode.getAttribute("aria-hidden")).toBe("true");

    control.set("reading");
    expect(btn.dataset.stage).toBe("reading");
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.textContent).toContain("Reading chain");
    expect(btn.querySelector(".action-label")).toBe(labelNode);

    control.set("signing");
    expect(btn.textContent).toContain("Waiting for wallet signature");
    control.set("submitting");
    expect(btn.textContent).toContain("Submitting");
    control.set("waiting", "", 0, 10_000);
    control.tick(20_000);
    expect(meterNode.style.getPropertyValue("--progress")).toBe("0.5");

    control.set("confirming", "", 2);
    expect(btn.textContent).toContain("Confirmations 2/3");
    expect(Number(meterNode.style.getPropertyValue("--progress"))).toBeCloseTo(2 / 3, 4);

    control.set("failed");
    expect(btn.dataset.stage).toBe("failed");
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-busy")).toBe("false");
    expect(btn.textContent).toContain("Retry");

    control.set("done");
    expect(btn.dataset.stage).toBe("done");
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-busy")).toBe("false");
    expect(btn.textContent).toContain("✓ Done");
    expect(meterNode.style.getPropertyValue("--progress")).toBe("1");

    control.reset();
    expect(btn.textContent).toBe("Claim reward");
    expect(btn.dataset.stage).toBe("ready");
  });

  it("suppresses continuous waiting progress when reduced motion is preferred", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    try {
      const btn = el("button", { className: "btn", textContent: "Publish root" });
      const control = actionButton(btn);
      const meter = btn.querySelector<HTMLElement>(".action-meter")!;

      control.set("waiting", "", 0, 10_000);
      control.tick(25_000);
      expect(meter.style.getPropertyValue("--progress")).toBe("0");

      control.set("confirming", "", 2);
      expect(Number(meter.style.getPropertyValue("--progress"))).toBeCloseTo(2 / 3, 4);

      const css = readFileSync(resolve(process.cwd(), "src/style.css"), "utf8");
      expect(css).toContain("@media (prefers-reduced-motion: reduce)");
      expect(css).toContain(".action-btn .action-meter");
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

describe("dashboard multi-stage actions", () => {
  it("drives Claim through real stages, handles failure, and succeeds on retry", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[5]!);
    const seenStages: string[] = [];
    let attempt = 0;

    world.probe.client.claim = async () => {
      attempt++;
      world.probe.client.onStage?.("reading");
      world.probe.client.onStage?.("signing");
      if (attempt === 1) throw new Error("The request was declined in the wallet.");
      world.probe.client.onStage?.("submitting");
      return "aa".repeat(32);
    };
    world.probe.client.confirmClaim = async (_hash, update) => {
      update(0, 1000);
      seenStages.push(world.host.querySelector<HTMLButtonElement>(".mine .action-btn")!.dataset.stage!);
      update(1, 2000);
      seenStages.push(world.host.querySelector<HTMLButtonElement>(".mine .action-btn")!.dataset.stage!);
      update(3, 3000);
    };

    const dash = world.mount("lace");
    await settle();

    const claimBtn = world.host.querySelector<HTMLButtonElement>(".mine .action-btn")!;
    claimBtn.click();
    await settle();

    expect(claimBtn.dataset.stage).toBe("failed");
    expect(claimBtn.textContent).toContain("Retry");
    expect(claimBtn.disabled).toBe(false);
    expect(claimBtn.getAttribute("aria-busy")).toBe("false");
    expect(world.host.querySelector(".mine .result")?.textContent).toContain("declined in the wallet");

    claimBtn.click();
    await settle();

    expect(seenStages).toEqual(["waiting", "confirming"]);
    expect(claimBtn.dataset.stage).toBe("done");
    expect(claimBtn.textContent).toContain("✓ Done");
    expect(world.host.querySelector(".mine .result")?.textContent).toContain("Reward claimed.");
    dash.stop();
  });

  it("drives Recompute root and Check claim through failure recovery and success", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[5]!);
    const origVerify = world.probe.client.verifyRoot.bind(world.probe.client);
    const verifySpy = vi
      .spyOn(world.probe.client, "verifyRoot")
      .mockRejectedValueOnce(new Error("Provider unavailable"))
      .mockImplementationOnce(() => origVerify());

    const claimCheckSpy = vi
      .spyOn(world.probe.client, "verifyClaim")
      .mockRejectedValueOnce(new Error("A transaction hash has 64 hexadecimal characters."))
      .mockResolvedValueOnce({
        txHash: "bb".repeat(32),
        campaignId: "ab".repeat(32),
        index: 0,
        holder: world.rows[0]!.address,
        amount: 10_000_000n,
        paid: 10_000_000n,
        receipt: null,
        blockHash: "cc".repeat(32),
        blockHeight: 123,
        confirmations: 4,
        time: TIMES[5]!,
        checks: [{ label: "Paid leaf 0", passed: true }],
      });

    const dash = world.mount("lace");
    await settle();

    const actionButtons = [...world.host.querySelectorAll<HTMLButtonElement>(".action-btn")];
    const verifyBtn = actionButtons.find((b) => b.textContent?.includes("Recompute the root"))!;
    const checkBtn = actionButtons.find((b) => b.textContent?.includes("Check this claim"))!;

    verifyBtn.click();
    await settle();
    expect(verifyBtn.dataset.stage).toBe("failed");
    expect(verifyBtn.disabled).toBe(false);
    expect(verifyBtn.textContent).toContain("Retry");

    verifyBtn.click();
    await settle();
    expect(verifySpy).toHaveBeenCalledTimes(2);
    expect(verifyBtn.dataset.stage).toBe("done");
    expect(verifyBtn.textContent).toContain("Matched");

    const input = world.host.querySelector<HTMLInputElement>("input.field")!;
    input.value = "bad";
    checkBtn.click();
    await settle();
    expect(checkBtn.dataset.stage).toBe("failed");
    expect(checkBtn.disabled).toBe(false);

    input.value = "bb".repeat(32);
    input.dispatchEvent(new Event("input"));
    expect(checkBtn.dataset.stage).toBe("ready");

    checkBtn.click();
    await settle();
    expect(claimCheckSpy).toHaveBeenCalledTimes(2);
    expect(checkBtn.dataset.stage).toBe("done");
    expect(checkBtn.textContent).toContain("Verified");
    dash.stop();
  });

  it("shows Operator controls for a quorum signer, passes cosigners, and tracks Publish root stages", async () => {
    const world = buildWorld("funded", "sponsor-holder", SHAPES[0]!, TIMES[1]!);
    const sponsorKey = world.probe.campaign().sponsor;
    const origOverview = world.probe.client.getOverview.bind(world.probe.client);
    vi.spyOn(world.probe.client, "getOverview").mockImplementation(async () => {
      const ov = await origOverview();
      return {
        ...ov,
        operator: {
          kind: "script",
          hash: "19".repeat(28),
          threshold: 2,
          signers: 3,
          quorumSigners: [sponsorKey, "22".repeat(28), "33".repeat(28)],
        },
      };
    });

    const passedCosigners: string[][] = [];
    const publishStages: string[] = [];
    let attempt = 0;
    world.probe.client.publishRoot = async (cosigners) => {
      attempt++;
      passedCosigners.push(cosigners);
      world.probe.client.onStage?.("reading");
      if (attempt === 1) throw new Error("Select at least 1 cosigner wallet (1/2 signers ready).");
      world.probe.client.onStage?.("signing");
      world.probe.client.onStage?.("submitting");
      return "dd".repeat(32);
    };
    world.probe.client.confirmPublish = async (_hash, update) => {
      update(0, 1000);
      const btn = [...world.host.querySelectorAll<HTMLButtonElement>(".action-btn")].find((b) => b.textContent?.includes("Publish the split"))!;
      publishStages.push(btn.dataset.stage!);
      update(2, 2000);
      publishStages.push(btn.dataset.stage!);
      update(3, 3000);
    };

    const dash = world.mount("lace");
    await settle();

    const publishBtn = [...world.host.querySelectorAll<HTMLButtonElement>(".action-btn")].find((b) => b.textContent?.includes("Publish the split"))!;
    expect(publishBtn.closest("section")?.hidden).toBe(false);
    expect(publishBtn.disabled).toBe(false);

    publishBtn.click();
    await settle();
    expect(publishBtn.dataset.stage).toBe("failed");
    expect(publishBtn.textContent).toContain("Retry");
    expect(passedCosigners[0]).toEqual([]);

    const cosignerCheckbox = world.host.querySelector<HTMLInputElement>(".cosigner-option input[type=checkbox]")!;
    cosignerCheckbox.checked = true;
    cosignerCheckbox.dispatchEvent(new Event("change"));

    publishBtn.click();
    await settle();
    expect(passedCosigners[1]).toEqual(["eternl"]);
    expect(publishStages).toEqual(["waiting", "confirming"]);
    expect(publishBtn.dataset.stage).toBe("done");
    expect(publishBtn.textContent).toContain("✓ Done");
    dash.stop();
  });
});
