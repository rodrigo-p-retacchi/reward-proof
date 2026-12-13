import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { CampaignClient, CreateCampaignInput, CreateCampaignResult } from "./client.js";
import { mountDashboard } from "./dashboard.js";
import { createDeployReviewDialog, isLabTestKey, validateDeployParties } from "./deploy-review.js";
import type { PreprodDeployment } from "./deployment.js";
import { addressOf } from "./overview.js";
import { paymentKeyHash } from "./wallet.js";
import { buildDeployCommand } from "./pending-deploy.js";
import { example } from "./scenario-presets.js";
import { buildWorld, settle, SHAPES, TIMES } from "./testkit.js";

const S1 = "a24cdb1b05a9da1d68456287adeec933316a853928212334899bfa44";
const S2 = "136ef10b19192c0499a3e507309a54f236ceefd12ee3a491e5161964";
const S3 = "4332449e4d40d1c40230c20789e5f8b7093b9e0f78f670d442ee9135";
const REAL_WALLET_PKH = "7ac74c037c2d770bccc9c62a7f8aac7dfe299b22f1a9a335242cb0d5";
const REAL_WALLET_ADDR = addressOf({ pkh: REAL_WALLET_PKH, skh: "0c3d4f200c94a37ffc0dbb002b22f36af5f7a7453f56c520fbfead16" }, 0);
const LAB_KEY_1 = "0".repeat(55) + "1";
const LAB_KEY_REPEATED = "aa".repeat(28);
const LAB_WALLET_ADDR = addressOf({ pkh: LAB_KEY_1, skh: "00".repeat(28) }, 0);

const SEED_DEPLOYMENT: PreprodDeployment = {
  campaignId: "6df71a2d52e648ac4075871fa1443f302da1241b3a23fbeb4bfe40cfc1d3cc6d",
  settings: {
    seedUtxo: { txHash: "dcc3dd6be4ef04097ae69f1f3fe6acd1dc2bcdd6307d1648625b790136227fab", outputIndex: 0 },
    authKeyHash: S1,
    applyDelay: 0,
  },
  attribution: {
    lpUnit: "66e79db2f7348df706229a3d033c8eb06992ecd9c2919b7539dcbef34c5044454d4f",
    fromSlot: 0,
    toSlot: 141340450,
    budget: 100_000_000n,
    attributionVersion: 1,
  },
  quorum: {
    signers: [S1, S2, S3],
    threshold: 2,
  },
};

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

function stubClient(onCreate?: (input: CreateCampaignInput) => Promise<CreateCampaignResult>): CampaignClient {
  return {
    connect: async () => REAL_WALLET_ADDR,
    disconnect: () => {},
    getCampaign: async () => {
      throw new Error("unused");
    },
    getOverview: async () => {
      throw new Error("unused");
    },
    verifyClaim: async () => {
      throw new Error("unused");
    },
    getMyReward: async () => null,
    verifyRoot: async () => {
      throw new Error("unused");
    },
    claim: async () => "",
    veto: async () => "",
    refund: async () => "",
    createCampaign:
      onCreate ??
      (async (input) => {
        const campaignId = "99".repeat(32);
        const txHash = "88".repeat(32);
        const command = buildDeployCommand({
          attributionVersion: input.attributionVersion,
          budget: input.budget,
          disputeSec: input.disputeSec,
          durationSec: input.durationSec,
          label: input.label,
          useQuorum: input.operatorMode === "quorum",
        });
        return {
          campaignId,
          txHash,
          command,
          pending: {
            campaignId,
            txHash,
            label: input.label,
            budget: input.budget.toString(),
            disputeSec: input.disputeSec,
            durationSec: input.durationSec,
            maxVetoes: input.maxVetoes,
            attributionVersion: input.attributionVersion,
            lpUnit: SEED_DEPLOYMENT.attribution.lpUnit,
            fromSlot: 0,
            toSlot: 141340450,
            command,
            createdAt: 1000,
          },
        };
      }),
  };
}

describe("real parties validation rules", () => {
  const validBase = {
    sponsorKey: REAL_WALLET_PKH,
    operatorMode: "quorum" as const,
    operatorKey: S1,
    quorumSigners: [S1, S2, S3],
    quorumThreshold: 2,
    budgetLovelace: 20_000_000n,
    disputeSec: 600,
    durationSec: 86_400,
    maxVetoes: 2,
    attributionVersion: 2 as const,
    minRewardPerLeaf: 2_000_000n,
  };

  it("identifies lab test keys and accepts real preprod key hashes", () => {
    expect(isLabTestKey(LAB_KEY_1)).toBe(true);
    expect(isLabTestKey("0".repeat(56))).toBe(true);
    expect(isLabTestKey(LAB_KEY_REPEATED)).toBe(true);
    expect(isLabTestKey(S1)).toBe(false);
    expect(isLabTestKey(S2)).toBe(false);
    expect(isLabTestKey(S3)).toBe(false);
    expect(isLabTestKey(REAL_WALLET_PKH)).toBe(false);
  });

  it("accepts real sponsor and 2-of-3 quorum from current deployment", () => {
    const result = validateDeployParties(validBase);
    expect(result.canSign).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.hasLabTestKey).toBe(false);
    expect(result.quorumScriptHash).toBe("1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d");
  });

  it("blocks signing when sponsor is missing or uses a lab test key", () => {
    const missing = validateDeployParties({ ...validBase, sponsorKey: null });
    expect(missing.canSign).toBe(false);
    expect(missing.errors[0]).toContain("Connect a preprod wallet");

    const labSponsor = validateDeployParties({ ...validBase, sponsorKey: LAB_KEY_1 });
    expect(labSponsor.canSign).toBe(false);
    expect(labSponsor.hasLabTestKey).toBe(true);
    expect(labSponsor.errors.join(" ")).toContain("lab test key");
  });

  it("blocks signing on invalid key hash format in quorum or single-key operator", () => {
    const badSigner = validateDeployParties({ ...validBase, quorumSigners: [S1, "xyz", S3] });
    expect(badSigner.canSign).toBe(false);
    expect(badSigner.errors.join(" ")).toContain("Signer S2 must be 56 hexadecimal");

    const badOp = validateDeployParties({ ...validBase, operatorMode: "key", operatorKey: "1234" });
    expect(badOp.canSign).toBe(false);
    expect(badOp.errors.join(" ")).toContain("Operator key hash must be 56 hexadecimal");
  });

  it("blocks signing when threshold exceeds signers or is below 1, or signers duplicate", () => {
    const tooHigh = validateDeployParties({ ...validBase, quorumThreshold: 4 });
    expect(tooHigh.canSign).toBe(false);
    expect(tooHigh.errors.join(" ")).toContain("threshold");

    const zero = validateDeployParties({ ...validBase, quorumThreshold: 0 });
    expect(zero.canSign).toBe(false);

    const dup = validateDeployParties({ ...validBase, quorumSigners: [S1, S1, S3] });
    expect(dup.canSign).toBe(false);
    expect(dup.errors.join(" ")).toContain("duplicated");
  });

  it("disables signing if any lab test key remains in quorum signers or single-key operator", () => {
    const labQuorum = validateDeployParties({ ...validBase, quorumSigners: [S1, LAB_KEY_1, S3] });
    expect(labQuorum.canSign).toBe(false);
    expect(labQuorum.hasLabTestKey).toBe(true);
    expect(labQuorum.errors.join(" ")).toContain("Signer S2 uses a lab test key");

    const labOp = validateDeployParties({ ...validBase, operatorMode: "key", operatorKey: LAB_KEY_REPEATED });
    expect(labOp.canSign).toBe(false);
    expect(labOp.hasLabTestKey).toBe(true);
    expect(labOp.errors.join(" ")).toContain("Operator key uses a lab test key");
  });

  it("requires a positive minRewardPerLeaf within the budget", () => {
    const zeroMin = validateDeployParties({ ...validBase, minRewardPerLeaf: 0n });
    expect(zeroMin.canSign).toBe(false);
    expect(zeroMin.errors.join(" ")).toContain("Minimum reward per leaf");

    const aboveBudget = validateDeployParties({ ...validBase, minRewardPerLeaf: 25_000_000n });
    expect(aboveBudget.canSign).toBe(false);
    expect(aboveBudget.errors.join(" ")).toContain("exceed the total campaign budget");
  });
});

describe("deploy review dialog", () => {
  it("prefills read-only sponsor and editable deployment quorum, enforces rules, and shows command on deploy", async () => {
    let submitted: CreateCampaignInput | null = null;
    const client = stubClient(async (input) => {
      submitted = input;
      const campaignId = "99".repeat(32);
      const txHash = "88".repeat(32);
      const command = buildDeployCommand({
        attributionVersion: input.attributionVersion,
        budget: input.budget,
        disputeSec: input.disputeSec,
        durationSec: input.durationSec,
        label: input.label,
        useQuorum: true,
      });
      return {
        campaignId,
        txHash,
        command,
        pending: {
          campaignId,
          txHash,
          label: input.label,
          budget: input.budget.toString(),
          disputeSec: input.disputeSec,
          durationSec: input.durationSec,
          maxVetoes: input.maxVetoes,
          attributionVersion: input.attributionVersion,
          lpUnit: SEED_DEPLOYMENT.attribution.lpUnit,
          fromSlot: 0,
          toSlot: 141340450,
          command,
          createdAt: 1000,
        },
      };
    });

    const dialog = createDeployReviewDialog({
      client,
      deployment: SEED_DEPLOYMENT,
      scenario: example("late"),
      label: "v2 · early vs late",
      connectedAddress: REAL_WALLET_ADDR,
    });
    document.body.append(dialog);

    const sponsorInput = dialog.querySelector<HTMLInputElement>('[aria-label="Sponsor key hash"]')!;
    expect(sponsorInput.readOnly).toBe(true);
    expect(sponsorInput.value).toBe(REAL_WALLET_PKH);

    const s1Input = dialog.querySelector<HTMLInputElement>('[aria-label="Quorum signer S1"]')!;
    const s2Input = dialog.querySelector<HTMLInputElement>('[aria-label="Quorum signer S2"]')!;
    const s3Input = dialog.querySelector<HTMLInputElement>('[aria-label="Quorum signer S3"]')!;
    const thresholdInput = dialog.querySelector<HTMLInputElement>('[aria-label="Quorum threshold"]')!;
    const signBtn = dialog.querySelector<HTMLButtonElement>(".action-btn")!;

    expect([s1Input.value, s2Input.value, s3Input.value]).toEqual([S1, S2, S3]);
    expect(thresholdInput.value).toBe("2");
    expect(dialog.querySelector<HTMLInputElement>('[aria-label="Minimum reward per leaf in ADA"]')!.value).toBe("2");
    expect(dialog.querySelector(".deploy-folded-summary")!.textContent).toContain("1 holder below 2.00 ADA will be folded");
    expect(dialog.querySelector(".deploy-folded-summary")!.textContent).toContain("1.5 ADA min UTxO");
    expect(signBtn.disabled).toBe(false);

    // Pasting a lab test key disables signing immediately
    s2Input.value = LAB_KEY_1;
    s2Input.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(true);
    expect(dialog.querySelector(".deploy-errors")!.textContent).toContain("lab test key");

    // Restoring real key re-enables signing
    s2Input.value = S2;
    s2Input.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(false);

    // Threshold > signers disables signing
    thresholdInput.value = "4";
    thresholdInput.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(true);

    thresholdInput.value = "2";
    thresholdInput.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(false);

    // Sign & deploy
    signBtn.click();
    await settle();

    expect(submitted).not.toBeNull();
    expect(submitted!.operatorMode).toBe("quorum");
    expect(submitted!.quorum).toEqual({ signers: [S1, S2, S3], threshold: 2 });
    expect(dialog.textContent).toContain("Campaign created on preprod.");
    for (const field of dialog.querySelectorAll<HTMLInputElement>("input")) expect(field.disabled).toBe(true);
    expect(dialog.querySelector<HTMLButtonElement>(".action-btn")!.disabled).toBe(true);
    expect(dialog.querySelector(".deploy-cmd")!.textContent).toContain("just deploy-campaign 2");
    expect([...dialog.querySelectorAll("button")].some((b) => b.textContent === "Copy command")).toBe(true);
    expect(dialog.textContent).not.toContain("Download JSON");
  });

  it("prefills editable single-key operator mode and validates key format and lab keys", () => {
    const dialog = createDeployReviewDialog({
      client: stubClient(),
      deployment: SEED_DEPLOYMENT,
      scenario: example("late"),
      label: "v2 · single-key",
      connectedAddress: REAL_WALLET_ADDR,
    });
    document.body.append(dialog);

    const modeSelect = dialog.querySelector<HTMLSelectElement>('[aria-label="Operator type"]')!;
    const opInput = dialog.querySelector<HTMLInputElement>('[aria-label="Operator key hash"]')!;
    const signBtn = dialog.querySelector<HTMLButtonElement>(".action-btn")!;

    modeSelect.value = "key";
    modeSelect.dispatchEvent(new Event("change"));
    // The connected wallet becomes the operator; no other key is filled in for the user.
    expect(opInput.value).toBe(paymentKeyHash(REAL_WALLET_ADDR));
    expect(signBtn.disabled).toBe(false);

    opInput.value = "not-hex";
    opInput.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(true);

    opInput.value = LAB_KEY_REPEATED;
    opInput.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(true);
    expect(dialog.querySelector(".deploy-errors")!.textContent).toContain("lab test key");

    opInput.value = S2;
    opInput.dispatchEvent(new Event("input"));
    expect(signBtn.disabled).toBe(false);
  });

  it("blocks signing if connected wallet resolves to a lab test key", () => {
    const dialog = createDeployReviewDialog({
      client: stubClient(),
      deployment: SEED_DEPLOYMENT,
      scenario: example("late"),
      label: "v2 · blocked",
      connectedAddress: LAB_WALLET_ADDR,
    });
    document.body.append(dialog);
    const signBtn = dialog.querySelector<HTMLButtonElement>(".action-btn")!;
    expect(signBtn.disabled).toBe(true);
    expect(dialog.querySelector(".deploy-errors")!.textContent).toContain("Sponsor key is a lab test key");
  });

  it("shows Waiting for confirmation and copyable just deploy-campaign command on the dashboard until indexed", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[5]!);
    const orig = world.probe.client.getOverview.bind(world.probe.client);
    let indexed = false;
    vi.spyOn(world.probe.client, "getOverview").mockImplementation(async () => {
      const ov = await orig();
      return indexed
        ? ov
        : {
            ...ov,
            pendingDeploys: [
              {
                campaignId: "99".repeat(32),
                txHash: "88".repeat(32),
                label: "v2 · newly deployed",
                budget: "20000000",
                disputeSec: 600,
                durationSec: 86400,
                maxVetoes: 2,
                attributionVersion: 2,
                lpUnit: SEED_DEPLOYMENT.attribution.lpUnit,
                fromSlot: 0,
                toSlot: 141340450,
                command: 'just deploy-campaign 2 20000000 600 86400 --label "v2 · newly deployed"',
                createdAt: 1000,
              },
            ],
          };
    });

    const dash = world.mount();
    await settle();

    const banner = world.host.querySelector<HTMLElement>(".pending-banner")!;
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain("Waiting for confirmation…");
    expect(banner.textContent).toContain("just deploy-campaign 2 20000000");
    expect([...banner.querySelectorAll("button")].some((b) => b.textContent === "Copy command")).toBe(true);

    indexed = true;
    dash.refresh();
    await settle();
    expect(banner.hidden).toBe(true);
    dash.stop();
  });

  it("shows how many holders were folded below minRewardPerLeaf in the rewards table", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[5]!);
    const orig = world.probe.client.getOverview.bind(world.probe.client);
    vi.spyOn(world.probe.client, "getOverview").mockImplementation(async () => {
      const ov = await orig();
      return {
        ...ov,
        attribution: {
          lpUnit: SEED_DEPLOYMENT.attribution.lpUnit,
          events: 3,
          fromSlot: 0,
          toSlot: 99,
          version: 2,
          minRewardPerLeaf: 2_000_000n,
          foldedCount: 2,
          breakdown: [],
        },
      };
    });

    const dash = world.mount();
    await settle();
    expect(world.host.textContent).toContain("2 holders below 2.00 ADA were folded into eligible rewards");
    expect(world.host.textContent).toContain("1.5 ADA min UTxO");
    dash.stop();
  });
});
