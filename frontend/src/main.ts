import type { Campaign, CampaignClient, Reward } from "./client.js";
import { explorerTxUrl } from "./client.js";
import { ChainCampaignClient } from "./client.chain.js";
import { formatAmount, formatCountdown, readableError } from "./format.js";
import { canClaim, canRefund, canVeto, isSponsor, type Availability } from "./rules.js";
import { listWallets, paymentKeyHash } from "./wallet.js";

const client: CampaignClient = new ChainCampaignClient();

type ActionName = "connect" | "verify" | "claim" | "veto" | "refund";

const state: {
  address: string | null;
  campaign: Campaign | null;
  reward: Reward;
  busy: ActionName | null;
} = { address: null, campaign: null, reward: null, busy: null };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function section(title: string, ...children: Node[]): HTMLElement {
  return el("section", { className: "card" }, [el("h2", { textContent: title }), ...children]);
}

const app = document.querySelector<HTMLElement>("#app")!;

const walletList = el("div", { className: "wallets" });
const addressLine = el("p", { className: "muted" });
const connectResult = el("div", { className: "result" });

const statusGrid = el("dl", { className: "grid" });
const rewardLine = el("p");

const verifyButton = el("button", { textContent: "Verify root" });
const verifyResult = el("div", { className: "result" });

const claimButton = el("button", { textContent: "Claim reward" });
const claimHint = el("p", { className: "hint" });
const claimResult = el("div", { className: "result" });

const vetoButton = el("button", { textContent: "Veto root", className: "secondary" });
const vetoHint = el("p", { className: "hint" });
const vetoResult = el("div", { className: "result" });

const refundButton = el("button", { textContent: "Refund remaining budget", className: "secondary" });
const refundHint = el("p", { className: "hint" });
const refundResult = el("div", { className: "result" });
const sponsorSection = section("Sponsor", vetoButton, vetoHint, vetoResult, refundButton, refundHint, refundResult);

app.append(
  el("h1", { textContent: "reward-proof" }),
  el("p", { className: "muted", textContent: "Cardano preprod" }),
  section("Wallet", walletList, addressLine, connectResult),
  section("Campaign", statusGrid, rewardLine),
  section("Verify root", verifyButton, verifyResult),
  section("Claim", claimButton, claimHint, claimResult),
  sponsorSection,
);

function showLoading(target: HTMLElement, text: string): void {
  target.className = "result loading";
  target.replaceChildren(text);
}

function showError(target: HTMLElement, error: unknown): void {
  target.className = "result error";
  target.replaceChildren(readableError(error));
}

function showTx(target: HTMLElement, label: string, txHash: string): void {
  target.className = "result success";
  target.replaceChildren(
    `${label} `,
    el("a", { href: explorerTxUrl(txHash), target: "_blank", rel: "noopener noreferrer", textContent: "View on explorer" }),
  );
}

async function refresh(): Promise<void> {
  if (state.address) {
    state.campaign = await client.getCampaign();
    state.reward = await client.getMyReward();
  }
  render();
}

async function run(name: ActionName, target: HTMLElement, task: () => Promise<void>): Promise<void> {
  if (state.busy) return;
  state.busy = name;
  render();
  try {
    await task();
  } catch (error) {
    showError(target, error);
  } finally {
    state.busy = null;
    await refresh().catch((error: unknown) => showError(target, error));
  }
}

function txAction(name: ActionName, target: HTMLElement, label: string, send: () => Promise<string>): () => void {
  return () =>
    void run(name, target, async () => {
      showLoading(target, "Waiting for the wallet and the network…");
      showTx(target, label, await send());
    });
}

claimButton.addEventListener("click", txAction("claim", claimResult, "Reward claimed.", () => client.claim()));
vetoButton.addEventListener("click", txAction("veto", vetoResult, "Root vetoed.", () => client.veto()));
refundButton.addEventListener("click", txAction("refund", refundResult, "Budget refunded.", () => client.refund()));

verifyButton.addEventListener("click", () =>
  void run("verify", verifyResult, async () => {
    showLoading(verifyResult, "Recomputing the root…");
    const { published, recomputed, matches } = await client.verifyRoot();
    verifyResult.className = matches ? "result success" : "result error";
    verifyResult.replaceChildren(
      el("p", { textContent: matches ? "The published root matches the recomputed one." : "The roots do not match." }),
      el("p", { className: "mono", textContent: `Published: ${published}` }),
      el("p", { className: "mono", textContent: `Recomputed: ${recomputed}` }),
    );
  }),
);

function connect(walletId: string): void {
  void run("connect", connectResult, async () => {
    showLoading(connectResult, "Connecting…");
    state.address = await client.connect(walletId);
    connectResult.className = "result";
    connectResult.replaceChildren();
  });
}

async function renderWallets(): Promise<void> {
  let wallets: { id: string; name: string; icon: string }[] = [];
  try {
    wallets = await listWallets();
  } catch (error) {
    showError(connectResult, error);
  }
  const buttons = wallets.map((wallet) => {
    const button = el("button", {}, [el("img", { src: wallet.icon, alt: "" }), wallet.name]);
    button.addEventListener("click", () => connect(wallet.id));
    return button;
  });
  walletList.replaceChildren(
    ...(buttons.length ? buttons : [el("p", { className: "muted", textContent: "No CIP-30 wallet found in this browser." })]),
  );
}

function row(term: string, value: string): Node[] {
  return [el("dt", { textContent: term }), el("dd", { textContent: value })];
}

function countdown(target: number | null, now: number, ended: string): string {
  if (target === null) return "Not started";
  return target > now ? `${formatCountdown(target - now)} left` : ended;
}

function applyAvailability(button: HTMLButtonElement, hint: HTMLElement, availability: Availability, extra?: string): void {
  const reason = !availability.allowed ? availability.reason : extra;
  button.disabled = state.busy !== null || state.address === null || reason !== undefined;
  hint.textContent = state.address === null ? "Connect a wallet first." : (reason ?? "");
}

function render(): void {
  const now = Date.now();
  const busy = state.busy !== null;
  walletList.querySelectorAll("button").forEach((button) => (button.disabled = busy));
  addressLine.textContent = state.address ? `Connected: ${state.address}` : "Not connected";
  verifyButton.disabled = busy || state.campaign?.root == null;

  const campaign = state.campaign;
  if (!campaign) {
    const text = state.address ? "Loading campaign…" : "Connect a wallet to load the campaign.";
    statusGrid.replaceChildren(el("p", { className: "muted", textContent: text }));
    rewardLine.textContent = "";
    sponsorSection.hidden = true;
    for (const [button, hint] of [[claimButton, claimHint], [vetoButton, vetoHint], [refundButton, refundHint]] as const) {
      button.disabled = true;
      hint.textContent = state.address ? "" : "Connect a wallet first.";
    }
    return;
  }

  statusGrid.replaceChildren(
    ...row("Campaign", campaign.id),
    ...row("Phase", campaign.phase),
    ...row("Balance", formatAmount(campaign.balance, campaign.rewardUnit)),
    ...row("Root", campaign.root ?? "Not published"),
    ...row("Dispute window", countdown(campaign.disputeEnd, now, "Ended")),
    ...row("Claim deadline", countdown(campaign.claimDeadline, now, "Passed")),
    ...row("Vetoes", `${campaign.vetoes} of ${campaign.maxVetoes}`),
  );

  const reward = state.reward;
  rewardLine.textContent = !state.address
    ? ""
    : reward
      ? `Your reward: ${formatAmount(reward.amount, campaign.rewardUnit)} (leaf ${reward.index})${reward.claimed ? ", already claimed" : ""}`
      : "This wallet has no reward in this campaign.";

  const rewardIssue = !reward ? "This wallet has no reward to claim." : reward.claimed ? "Already claimed." : undefined;
  applyAvailability(claimButton, claimHint, canClaim(campaign, now), rewardIssue);
  sponsorSection.hidden = !isSponsor(campaign, state.address ? paymentKeyHash(state.address) : null);
  applyAvailability(vetoButton, vetoHint, canVeto(campaign, now));
  applyAvailability(refundButton, refundHint, canRefund(campaign, now));
}

void renderWallets();
void refresh().catch((error: unknown) => showError(connectResult, error));
setInterval(render, 1000);
