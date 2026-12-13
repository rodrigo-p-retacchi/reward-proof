import { attributeBreakdown, DEFAULT_MIN_REWARD_PER_LEAF, quorumScript, type LpEvent } from "reward-proof-off-chain";

import { actionButton } from "./action-button.js";
import { explorerTxUrl, type CampaignClient, type CreateCampaignResult } from "./client.js";
import type { PreprodDeployment, QuorumInfo } from "./deployment.js";
import { el } from "./dom.js";
import { formatAda, readableError, shorten } from "./format.js";
import { buildDeployCommand } from "./pending-deploy.js";
import type { Scenario } from "./scenario-engine.js";
import { listWallets, paymentKeyHash, walletIcon } from "./wallet.js";

export type OperatorMode = "quorum" | "key";

export type DeployPartiesInput = {
  sponsorKey: string | null;
  operatorMode: OperatorMode;
  operatorKey: string;
  quorumSigners: string[];
  quorumThreshold: number;
  budgetLovelace: bigint;
  disputeSec: number;
  durationSec: number;
  maxVetoes: number;
  attributionVersion: 1 | 2;
  minRewardPerLeaf: bigint;
};

export type DeployValidation = {
  valid: boolean;
  canSign: boolean;
  errors: string[];
  hasLabTestKey: boolean;
  quorumScriptHash: string | null;
};

const HEX_56 = /^[0-9a-f]{56}$/i;
const LAB_SEQUENTIAL_KEY = /^0{48}[0-9a-f]{8}$/i;
const SYNTHETIC_REPEATED_KEY = /^([0-9a-f]{2})\1{27}$/i;

export const MIN_DISPUTE_SEC = 600;
export const MIN_CLAIM_WINDOW_SEC = 3600;
const TX_TTL_SEC = 600;

/**
 * Lab and test fixtures use sequential zero-padded key hashes (0000...0001)
 * or single repeated-byte placeholders (aa...aa). Never allow them on preprod.
 */
export function isLabTestKey(hash: string): boolean {
  const normalized = hash.trim().toLowerCase();
  if (!HEX_56.test(normalized)) return false;
  return LAB_SEQUENTIAL_KEY.test(normalized) || SYNTHETIC_REPEATED_KEY.test(normalized);
}

export function isValidKeyHash(hash: string): boolean {
  return HEX_56.test(hash.trim());
}

export function validateDeployParties(input: DeployPartiesInput): DeployValidation {
  const errors: string[] = [];
  let hasLabTestKey = false;
  let quorumScriptHash: string | null = null;

  const sponsor = input.sponsorKey?.trim() ?? "";
  if (!sponsor) {
    errors.push("Connect a preprod wallet to set the sponsor.");
  } else if (!isValidKeyHash(sponsor)) {
    errors.push("Sponsor key hash must be 56 hexadecimal characters.");
  } else if (isLabTestKey(sponsor)) {
    hasLabTestKey = true;
    errors.push("Sponsor key is a lab test key and cannot be used on preprod.");
  }

  if (input.operatorMode === "quorum") {
    const cleaned = input.quorumSigners.map((s) => s.trim());
    if (cleaned.length === 0) {
      errors.push("Add at least one quorum signer.");
    }
    const seen = new Set<string>();
    cleaned.forEach((signer, idx) => {
      const tag = `S${idx + 1}`;
      if (!isValidKeyHash(signer)) {
        errors.push(`Signer ${tag} must be 56 hexadecimal characters.`);
      } else {
        if (isLabTestKey(signer)) {
          hasLabTestKey = true;
          errors.push(`Signer ${tag} uses a lab test key and cannot be used on preprod.`);
        }
        const lower = signer.toLowerCase();
        if (seen.has(lower)) {
          errors.push(`Signer ${tag} is duplicated.`);
        }
        seen.add(lower);
      }
    });

    if (
      !Number.isInteger(input.quorumThreshold) ||
      input.quorumThreshold < 1 ||
      input.quorumThreshold > cleaned.length
    ) {
      errors.push(`Quorum threshold must be between 1 and ${Math.max(1, cleaned.length)}.`);
    }

    if (errors.length === 0 || (cleaned.length > 0 && cleaned.every((s) => isValidKeyHash(s)) && seen.size === cleaned.length && Number.isInteger(input.quorumThreshold) && input.quorumThreshold >= 1 && input.quorumThreshold <= cleaned.length)) {
      try {
        quorumScriptHash = quorumScript(
          { signers: cleaned.map((s) => s.toLowerCase()), threshold: input.quorumThreshold },
          "preprod",
        ).scriptHash;
      } catch {
        quorumScriptHash = null;
      }
    }
  } else {
    const op = input.operatorKey.trim();
    if (!isValidKeyHash(op)) {
      errors.push("Operator key hash must be 56 hexadecimal characters.");
    } else if (isLabTestKey(op)) {
      hasLabTestKey = true;
      errors.push("Operator key uses a lab test key and cannot be used on preprod.");
    }
  }

  if (input.budgetLovelace <= 0n) {
    errors.push("Budget must be greater than 0 ADA.");
  }
  if (input.minRewardPerLeaf <= 0n) {
    errors.push("Minimum reward per leaf must be greater than 0 ADA (recommended: 2 ADA to cover Cardano's ~1.5 ADA min UTxO).");
  } else if (input.budgetLovelace > 0n && input.minRewardPerLeaf > input.budgetLovelace) {
    errors.push("Minimum reward per leaf cannot exceed the total campaign budget.");
  }
  if (!Number.isSafeInteger(input.disputeSec) || input.disputeSec < MIN_DISPUTE_SEC) {
    errors.push(`Dispute window must be at least ${MIN_DISPUTE_SEC} seconds.`);
  }
  if (!Number.isSafeInteger(input.maxVetoes) || input.maxVetoes < 0 || input.maxVetoes > 10) {
    errors.push("Max vetoes must be an integer between 0 and 10.");
  }
  const minDuration = 2 * (Math.max(0, input.maxVetoes) + 1) * Math.max(MIN_DISPUTE_SEC, input.disputeSec) + MIN_CLAIM_WINDOW_SEC + TX_TTL_SEC;
  if (!Number.isSafeInteger(input.durationSec) || input.durationSec < minDuration) {
    errors.push(`Campaign duration must be at least ${minDuration} seconds to fit every veto round and the claim window.`);
  }

  const valid = errors.length === 0 && !hasLabTestKey;
  return { valid, canSign: valid, errors, hasLabTestKey, quorumScriptHash };
}

export type DeployReviewOptions = {
  client: CampaignClient;
  deployment: PreprodDeployment;
  scenario: Scenario;
  label: string;
  connectedAddress?: string | null;
  onDeployed?: (result: CreateCampaignResult) => void;
};

export function createDeployReviewDialog(options: DeployReviewOptions): HTMLDialogElement {
  const { client, deployment, scenario } = options;
  const dialog = el("dialog", { className: "deploy-dialog", ariaLabel: "Review and deploy to preprod" });

  let connectedAddress: string | null = options.connectedAddress ?? null;
  let operatorMode: OperatorMode = deployment.quorum ? "quorum" : "key";
  // A single-key operator starts as the connected wallet, never as someone else's key.
  let operatorKey: string = (options.connectedAddress ? paymentKeyHash(options.connectedAddress) : null) ?? "";
  let deployed_ = false;
  let quorumSigners: string[] = deployment.quorum ? [...deployment.quorum.signers] : [deployment.settings.authKeyHash];
  let quorumThreshold: number = deployment.quorum?.threshold ?? 1;
  let attributionVersion: 1 | 2 = 2;
  let budgetAda = Number(BigInt(scenario.budget)) / 1_000_000;
  let minRewardAda = Number(DEFAULT_MIN_REWARD_PER_LEAF) / 1_000_000;
  let disputeSec = MIN_DISPUTE_SEC;
  let durationSec = 86_400;
  let maxVetoes = 2;
  let campaignLabel = options.label.trim() || `v2 · preprod`;

  const closeBtn = el("button", { type: "button", className: "btn secondary small", textContent: "Close" });
  closeBtn.addEventListener("click", () => dialog.close());

  const walletStatus = el("span", { className: "label" });
  const walletChoices = el("div", { className: "wallet-list deploy-wallets" });
  const connectBtn = el("button", { type: "button", className: "btn secondary small", textContent: "Connect wallet" });

  const sponsorInput = el("input", {
    type: "text",
    className: "field mono",
    readOnly: true,
    ariaLabel: "Sponsor key hash",
    placeholder: "Connect a preprod wallet",
  });
  const sponsorNote = el("p", { className: "hint", textContent: "Read-only: always set to your connected wallet." });

  const modeSelect = el("select", { className: "campaign-select", ariaLabel: "Operator type" }, [
    el("option", { value: "quorum", textContent: "Quorum script (multi-signer)", selected: operatorMode === "quorum" }),
    el("option", { value: "key", textContent: "Single key hash", selected: operatorMode === "key" }),
  ]);

  const operatorKeyInput = el("input", {
    type: "text",
    className: "field mono",
    ariaLabel: "Operator key hash",
    value: operatorKey,
    placeholder: "Connect a wallet, or paste the operator's key hash",
    spellcheck: false,
  });
  const useMyKeyBtn = el("button", { type: "button", className: "btn secondary small", textContent: "Use connected wallet" });
  useMyKeyBtn.addEventListener("click", () => {
    const key = sponsorKey();
    if (!key) return;
    operatorKey = key;
    operatorKeyInput.value = key;
    updateValidation();
  });
  const operatorKeyGroup = el("div", { className: "deploy-field" }, [
    el("label", { className: "label", textContent: "Operator key hash (56 hex)" }),
    operatorKeyInput,
    useMyKeyBtn,
  ]);

  const thresholdInput = el("input", {
    type: "number",
    className: "field mono",
    ariaLabel: "Quorum threshold",
    min: "1",
    step: "1",
    value: String(quorumThreshold),
  });
  const signersHost = el("div", { className: "deploy-signers" });
  const addSignerBtn = el("button", { type: "button", className: "btn secondary small", textContent: "Add signer" });
  const quorumHashOut = el("p", { className: "hint mono deploy-quorum-hash" });
  const quorumGroup = el("div", { className: "deploy-quorum" }, [
    el("div", { className: "deploy-field" }, [
      el("label", { className: "label", textContent: "Quorum threshold (k of n)" }),
      thresholdInput,
    ]),
    el("div", { className: "label", textContent: "Quorum signers (prefilled from current deployment)" }),
    signersHost,
    addSignerBtn,
    quorumHashOut,
  ]);

  const labelInput = el("input", { type: "text", className: "field", ariaLabel: "Campaign label", value: campaignLabel });
  const versionSelect = el("select", { className: "campaign-select", ariaLabel: "Attribution version" }, [
    el("option", { value: "2", textContent: "v2 (time-weighted LP × time)", selected: true }),
    el("option", { value: "1", textContent: "v1 (net minted LP)" }),
  ]);
  const budgetInput = el("input", {
    type: "number",
    className: "field mono",
    ariaLabel: "Budget in ADA",
    min: "1",
    step: "1",
    value: String(Math.max(1, Math.round(budgetAda))),
  });
  const minRewardInput = el("input", {
    type: "number",
    className: "field mono",
    ariaLabel: "Minimum reward per leaf in ADA",
    min: "0.1",
    step: "0.5",
    value: String(minRewardAda),
  });
  const foldedSummary = el("p", { className: "hint deploy-folded-summary" });
  const disputeInput = el("input", {
    type: "number",
    className: "field mono",
    ariaLabel: "Dispute window in seconds",
    min: String(MIN_DISPUTE_SEC),
    step: "60",
    value: String(disputeSec),
  });
  const durationInput = el("input", {
    type: "number",
    className: "field mono",
    ariaLabel: "Duration in seconds",
    min: "7800",
    step: "600",
    value: String(durationSec),
  });

  const errorList = el("ul", { className: "deploy-errors", role: "alert" });
  const signBtn = el("button", { type: "button", className: "btn", textContent: "Sign & deploy to preprod" });
  const signAction = actionButton(signBtn);
  const resultBox = el("div", { className: "result" });

  /** Freezes the form while a deploy is in flight, and for good once it succeeded. */
  function lockForm(locked: boolean): void {
    for (const node of dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>("input, select, textarea, button")) {
      if (node === closeBtn || node === signBtn || resultBox.contains(node)) continue;
      node.disabled = locked;
    }
  }

  function sponsorKey(): string | null {
    if (!connectedAddress) return null;
    return paymentKeyHash(connectedAddress);
  }

  function currentBudgetLovelace(): bigint {
    const parsed = Number(budgetInput.value);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0n;
    return BigInt(Math.round(parsed * 1_000_000));
  }

  function currentMinRewardLovelace(): bigint {
    const parsed = Number(minRewardInput.value);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0n;
    return BigInt(Math.round(parsed * 1_000_000));
  }

  function previewFoldedCount(budget: bigint, minReward: bigint): number {
    if (budget <= 0n || minReward <= 0n) return 0;
    const holder = (id: number, qty: number) => ({
      pkh: (id + 1).toString(16).padStart(56, "0"),
      skh: "00".repeat(28),
      qty: BigInt(qty),
    });
    const events: LpEvent[] = scenario.events.map((e, i) => ({
      slot: e.slot,
      txHash: i.toString(16).padStart(64, "0"),
      mints: e.kind === "mint" ? [holder(e.holder, e.quantity)] : [],
      burns: e.kind === "burn" ? [holder(e.holder, e.quantity)] : [],
      ...(e.kind === "transfer" ? { transfersOut: [holder(e.holder, e.quantity)], transfersIn: [holder(e.receiver, e.quantity)] } : {}),
    }));
    const rows = attributeBreakdown(events, {
      budget,
      fromSlot: 0,
      toSlot: scenario.end,
      version: attributionVersion,
      minRewardPerLeaf: minReward,
    });
    return rows.filter((row) => row.folded).length;
  }

  function currentInput(): DeployPartiesInput {
    return {
      sponsorKey: sponsorKey(),
      operatorMode,
      operatorKey,
      quorumSigners,
      quorumThreshold,
      budgetLovelace: currentBudgetLovelace(),
      disputeSec: Number(disputeInput.value),
      durationSec: Number(durationInput.value),
      maxVetoes,
      attributionVersion,
      minRewardPerLeaf: currentMinRewardLovelace(),
    };
  }

  function renderSigners(): void {
    signersHost.replaceChildren(
      ...quorumSigners.map((signer, index) => {
        const input = el("input", {
          type: "text",
          className: "field mono",
          ariaLabel: `Quorum signer S${index + 1}`,
          value: signer,
          spellcheck: false,
        });
        input.addEventListener("input", () => {
          quorumSigners[index] = input.value;
          updateValidation();
        });
        const remove = el("button", {
          type: "button",
          className: "btn secondary small",
          textContent: "Remove",
          disabled: quorumSigners.length <= 1,
        });
        remove.addEventListener("click", () => {
          quorumSigners.splice(index, 1);
          renderSigners();
          updateValidation();
        });
        return el("div", { className: "deploy-signer-row" }, [
          el("span", { className: "label mono", textContent: `S${index + 1}` }),
          input,
          remove,
        ]);
      }),
    );
  }

  function updateValidation(): DeployValidation {
    const key = sponsorKey();
    sponsorInput.value = key ?? "";
    if (key && !operatorKey.trim()) {
      operatorKey = key;
      operatorKeyInput.value = key;
    }
    walletStatus.textContent = connectedAddress
      ? `Connected: ${shorten(connectedAddress, 14, 8)}`
      : "No wallet connected";
    operatorKeyGroup.hidden = operatorMode !== "key";
    quorumGroup.hidden = operatorMode !== "quorum";

    const input = currentInput();
    const check = validateDeployParties(input);
    const folded = previewFoldedCount(input.budgetLovelace, input.minRewardPerLeaf);
    foldedSummary.textContent =
      input.minRewardPerLeaf > 0n
        ? folded > 0
          ? `${folded} ${folded === 1 ? "holder" : "holders"} below ${formatAda(input.minRewardPerLeaf)} ADA will be folded into eligible shares (Cardano outputs require ~1.5 ADA min UTxO).`
          : `0 holders folded under the ${formatAda(input.minRewardPerLeaf)} ADA minimum (Cardano outputs require ~1.5 ADA min UTxO).`
        : "Set a positive minimum reward per leaf (default 2.00 ADA) so payouts exceed Cardano's ~1.5 ADA min UTxO.";
    quorumHashOut.textContent = check.quorumScriptHash
      ? `Operator quorum script hash: ${shorten(check.quorumScriptHash, 12, 8)} (${quorumThreshold} of ${quorumSigners.length})`
      : "";

    errorList.hidden = check.errors.length === 0;
    errorList.replaceChildren(...check.errors.map((msg) => el("li", { textContent: msg })));

    if (!signAction.isBusy()) {
      signBtn.disabled = deployed_ || !check.canSign || !client.createCampaign;
    }
    return check;
  }

  connectBtn.addEventListener("click", async () => {
    const wallets = await listWallets().catch(() => []);
    if (wallets.length === 0) {
      walletChoices.replaceChildren(el("p", { className: "hint", textContent: "No CIP-30 wallet found. Install Lace or Eternl on preprod." }));
      return;
    }
    walletChoices.replaceChildren(
      ...wallets.map((wallet) => {
        const btn = el("button", { type: "button", className: "btn secondary small" }, [
          el("img", { src: walletIcon(wallet.icon), alt: "" }),
          wallet.name,
        ]);
        btn.addEventListener("click", async () => {
          try {
            walletStatus.textContent = `Connecting ${wallet.name}…`;
            connectedAddress = await client.connect(wallet.id);
            walletChoices.replaceChildren();
            updateValidation();
          } catch (error) {
            resultBox.className = "result error";
            resultBox.replaceChildren(readableError(error));
          }
        });
        return btn;
      }),
    );
  });

  modeSelect.addEventListener("change", () => {
    operatorMode = modeSelect.value === "key" ? "key" : "quorum";
    updateValidation();
  });
  operatorKeyInput.addEventListener("input", () => {
    operatorKey = operatorKeyInput.value;
    updateValidation();
  });
  thresholdInput.addEventListener("input", () => {
    quorumThreshold = Number(thresholdInput.value);
    updateValidation();
  });
  addSignerBtn.addEventListener("click", () => {
    quorumSigners.push("");
    renderSigners();
    updateValidation();
  });
  labelInput.addEventListener("input", () => {
    campaignLabel = labelInput.value;
  });
  versionSelect.addEventListener("change", () => {
    attributionVersion = versionSelect.value === "1" ? 1 : 2;
    updateValidation();
  });
  budgetInput.addEventListener("input", () => {
    budgetAda = Number(budgetInput.value);
    updateValidation();
  });
  minRewardInput.addEventListener("input", () => {
    minRewardAda = Number(minRewardInput.value);
    updateValidation();
  });
  disputeInput.addEventListener("input", () => {
    disputeSec = Number(disputeInput.value);
    updateValidation();
  });
  durationInput.addEventListener("input", () => {
    durationSec = Number(durationInput.value);
    updateValidation();
  });

  signBtn.addEventListener("click", async () => {
    const check = updateValidation();
    if (deployed_ || !check.canSign || !client.createCampaign) return;
    lockForm(true);
    signAction.set("reading");
    resultBox.className = "result loading";
    resultBox.replaceChildren("Preparing transaction for preprod…");
    client.onStage = (stage, detail) => signAction.set(stage, detail);
    client.onProgress = (msg) => {
      resultBox.className = "result loading";
      resultBox.replaceChildren(msg);
    };
    try {
      const budget = currentBudgetLovelace();
      const minRewardPerLeaf = currentMinRewardLovelace();
      const quorum: QuorumInfo | undefined =
        operatorMode === "quorum"
          ? {
              signers: quorumSigners.map((s) => s.trim().toLowerCase()),
              threshold: quorumThreshold,
            }
          : undefined;
      const deployed = await client.createCampaign({
        label: campaignLabel.trim() || `v${attributionVersion} · ${formatAda(budget)} ADA`,
        budget,
        disputeSec: Number(disputeInput.value),
        durationSec: Number(durationInput.value),
        maxVetoes,
        attributionVersion,
        minRewardPerLeaf,
        operatorMode,
        operatorKey: operatorMode === "key" ? operatorKey.trim().toLowerCase() : undefined,
        quorum,
      });
      deployed_ = true;
      signAction.set("done");

      const command =
        deployed.command ||
        buildDeployCommand({
          attributionVersion,
          budget,
          disputeSec: Number(disputeInput.value),
          durationSec: Number(durationInput.value),
          maxVetoes,
          minRewardPerLeaf,
          label: campaignLabel.trim(),
          useQuorum: operatorMode === "quorum",
        });

      const copyCmd = el("button", { type: "button", className: "btn secondary small", textContent: "Copy command" });
      copyCmd.addEventListener("click", () => {
        void navigator.clipboard.writeText(command).then(
          () => (copyCmd.textContent = "Copied"),
          () => (copyCmd.textContent = "Copy failed"),
        );
      });

      resultBox.className = "result success";
      resultBox.replaceChildren(
        el("p", { className: "deploy-waiting", textContent: "Campaign created on preprod. It shows in the campaign list within about a minute." }),
        el("div", { className: "kv" }, [
          el("span", { className: "label", textContent: "Transaction" }),
          el("a", {
            href: explorerTxUrl(deployed.txHash),
            target: "_blank",
            rel: "noopener noreferrer",
            className: "hash",
            textContent: shorten(deployed.txHash, 14, 10),
          }),
        ]),
        el("div", { className: "kv" }, [
          el("span", { className: "label", textContent: "Record in the repo" }),
          el("code", { className: "deploy-cmd mono", textContent: command }),
          copyCmd,
        ]),
        el("div", { className: "actions left" }, [
          el("a", {
            href: `./?campaign=${encodeURIComponent(deployed.campaignId)}`,
            className: "btn small",
            textContent: "Open the campaign",
          }),
        ]),
      );
      // The success box sits below the form; bring it into view so the result is where the user looks.
      resultBox.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      options.onDeployed?.(deployed);
    } catch (error) {
      lockForm(false);
      signAction.set("failed");
      resultBox.className = "result error";
      resultBox.replaceChildren(readableError(error));
    } finally {
      client.onStage = undefined;
      client.onProgress = undefined;
      updateValidation();
    }
  });

  dialog.replaceChildren(
    el("div", { className: "deploy-head" }, [
      el("h2", { textContent: "Review & deploy to preprod" }),
      closeBtn,
    ]),
    el("p", {
      className: "deploy-warning",
      textContent: "Real Cardano preprod transaction. Lab test keys are blocked and never used on chain.",
    }),
    el("div", { className: "deploy-wallet-row" }, [walletStatus, connectBtn]),
    walletChoices,
    el("div", { className: "deploy-field" }, [
      el("label", { className: "label", textContent: "Sponsor (connected wallet)" }),
      sponsorInput,
      sponsorNote,
    ]),
    el("div", { className: "deploy-field" }, [
      el("label", { className: "label", textContent: "Operator" }),
      modeSelect,
    ]),
    operatorKeyGroup,
    quorumGroup,
    el("div", { className: "deploy-terms" }, [
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Label" }), labelInput]),
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Attribution rule" }), versionSelect]),
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Budget (ADA)" }), budgetInput]),
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Min reward per leaf (ADA)" }), minRewardInput]),
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Dispute window (s)" }), disputeInput]),
      el("div", { className: "deploy-field" }, [el("label", { className: "label", textContent: "Duration (s)" }), durationInput]),
    ]),
    foldedSummary,
    errorList,
    el("div", { className: "actions left" }, [signBtn]),
    resultBox,
  );

  renderSigners();
  updateValidation();
  return dialog;
}
