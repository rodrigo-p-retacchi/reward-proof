import { actionButton, type ActionButton } from "./action-button.js";
import { explorerAddressUrl, explorerTxUrl, type CampaignClient, type Overview } from "./client.js";
import { downloadText, evidenceJson, makeEvidence } from "./evidence.js";
import { campaignName, campaignOptionText, formatAda, formatBigInt, formatCountdown, formatDateTime, formatShare, readableError, shareWidth, shorten } from "./format.js";
import { hashChip } from "./hash-chip.js";
import { scrollBehavior } from "./motion.js";
import { readOpenSections, techSection, writeOpenSections, type SectionId } from "./tech-sections.js";
import { canClaim, canPublish, canRefund, canVeto, isOperator, isSponsor, statusOf, STEPS, type Availability } from "./rules.js";
import { el } from "./dom.js";
import { findWallet, forgetWallet, recalledWallet, rememberWallet } from "./session.js";
import { addressKeys, isWalletEnabled, listWallets, paymentKeyHash, walletIcon } from "./wallet.js";

export type DashboardOptions = {
  client: CampaignClient;
  now: () => number;
  walletId?: string;
};

export type Dashboard = { refresh: () => void; stop: () => void };

export function mountDashboard(app: HTMLElement, options: DashboardOptions): Dashboard {
  const { client, now: clock } = options;

  type ActionName = "connect" | "verify" | "check-claim" | "claim" | "publish" | "veto" | "refund" | "dispute" | "resolve-dispute";

  const state: {
    address: string | null;
    walletId: string | null;
    overview: Overview | null;
    loadError: string | null;
    busy: ActionName | null;
  } = { address: null, walletId: null, overview: null, loadError: null, busy: null };

  function link(text: string, href: string, className = ""): HTMLAnchorElement {
    return el("a", { textContent: text, href, target: "_blank", rel: "noopener noreferrer", className });
  }

  function card(title: string, ...children: (Node | string)[]): HTMLElement {
    return el("section", { className: "card" }, [el("h2", { textContent: title }), ...children]);
  }

  const connectButton = el("button", { id: "connect-button", className: "btn secondary small", textContent: "Connect wallet" });
  const campaignSelect = el("select", { className: "campaign-select", ariaLabel: "Select campaign" });
  const campaignBar = el("div", { className: "campaign-bar", hidden: true }, [
    el("span", { className: "label", textContent: "Campaign" }),
    campaignSelect,
  ]);
  const pendingBanner = el("section", { className: "card pending-banner", hidden: true, ariaLive: "polite" });
  const defaultLead =
    "Rewards calculated from public liquidity history. Anyone can check the split before claiming.";
  const title = el("h1", { className: "campaign-title", textContent: "Reward campaign" });
  const primaryButton = el("button", { className: "btn primary-action", textContent: "Connect wallet" });
  let primaryTarget: HTMLButtonElement | null = null;
  let primaryOnClick: (() => void) | null = null;
  primaryButton.addEventListener("click", () => primaryOnClick?.());
  const lead = el("p", { className: "lead", textContent: defaultLead });
  const statusPill = el("span", { className: "pill plain", textContent: "Loading campaign…" });
  let updatedAt: number | null = null;
  const freshness = el("span", {className:"label"});
  const refresh = el("button", {className:"btn secondary small",textContent:"Refresh"});
  refresh.onclick = () => void loadOverview();
  const loadError = el("div", { className: "result" });
  const verifyHero = el("button", { className: "btn", textContent: "Check the split" });
  const contractLink = link("View the contract", "#", "btn secondary");

  const bigNumber = el("div", { className: "big skeleton", textContent: "…" });
  const subLine = el("div", { className: "sub" });
  const barFill = el("span");
  const bar = el("div", { className: "bar" }, [barFill]);
  const budgetLegend = el("dl", { className: "budget-tiles" });
  const progressLine = el("div", { className: "label" });
  const shardLine = el("div", { className: "label shard-info", hidden: true });
  const disputeValue = el("div", { className: "value", textContent: "…" });
  const disputeNote = el("div", { className: "label" });
  const deadlineValue = el("div", { className: "value", textContent: "…" });
  const deadlineNote = el("div", { className: "label" });
  const operatorValue = el("div", { className: "value", textContent: "…" });
  const operatorNote = el("div", { className: "label" });
  const operatorSigners = el("div", { className: "signer-list" });

  const stepsList = el(
    "ol",
    { className: "steps" },
    STEPS.map((name) => el("li", { className: "step", textContent: name === "Root published" ? "Split published" : name })),
  );

  const phaseProgress = el("progress", { className: "sr-only", max: STEPS.length - 1, value: 0, ariaLabel: "Campaign phase" });
  const attributionBadge = el("div", { className: "attribution-rule label", textContent: "Attribution: v1 net mint" });
  const lpTimeHead = el("th", { className: "num", textContent: "LP × time", hidden: true });
  const rewardsBody = el("tbody");
  const rewardsNote = el("p", { className: "hint" });
  const computedBody = el("div", { className: "computed-body" });
  const computedCard = card("How the split was computed", computedBody);
  computedCard.hidden = true;

  const mineBody = el("div");
  const mineResult = el("div", { className: "result" });
  const claimButton = el("button", { className: "btn", textContent: "Claim reward" });
  const claimAction = actionButton(claimButton);
  const claimHint = el("p", { className: "hint" });
  const disputeReasonInput = el("input", {
    type: "text",
    className: "dispute-field",
    placeholder: "Reason for dispute (hashed on chain)",
    ariaLabel: "Reason for dispute",
  });
  const disputeButton = el("button", { className: "btn secondary", textContent: "Dispute the split" });
  const disputeHint = el("p", { className: "hint" });
  const disputeControls = el("div", { className: "dispute-open-wrap", hidden: true }, [
    disputeReasonInput,
    disputeButton,
    disputeHint,
  ]);

  const disputeSummary = el("p", { className: "sub" });
  const disputeList = el("ul", { className: "dispute-list" });
  const disputeResult = el("div", { className: "result" });
  const disputesCard = card("Holder disputes", disputeSummary, disputeList, disputeResult);
  disputesCard.hidden = true;

  const vetoButton = el("button", { className: "btn secondary", textContent: "Veto the split" });
  const vetoHint = el("p", { className: "hint" });
  const refundButton = el("button", { className: "btn secondary", textContent: "Refund the remaining budget" });
  const refundHint = el("p", { className: "hint" });
  const sponsorResult = el("div", { className: "result" });
  const sponsorCard = card(
    "Sponsor controls",
    el("p", { className: "hint", textContent: "Only the campaign sponsor sees this card." }),
    vetoButton,
    vetoHint,
    refundButton,
    refundHint,
    sponsorResult,
  );

  const cosignerList = el("div", { className: "cosigner-list" });
  const cosignerWrap = el("div", { className: "cosigner-wrap", hidden: true }, [
    el("div", { className: "label", textContent: "Additional quorum signers" }),
    cosignerList,
  ]);
  const publishButton = el("button", { className: "btn", textContent: "Publish the split" });
  const publishAction = actionButton(publishButton);
  const publishHint = el("p", { className: "hint" });
  const operatorResult = el("div", { className: "result" });
  const operatorCard = card(
    "Operator controls",
    el("p", { className: "hint", textContent: "Only the campaign operator or a quorum signer sees this card." }),
    cosignerWrap,
    publishButton,
    publishHint,
    operatorResult,
  );
  operatorCard.hidden = true;
  const selectedCosigners = new Set<string>();
  let cosignersForWallet: string | null = null;

  const evidenceButton = el("button", { className: "btn secondary", textContent: "Download evidence" });
  const verifyButton = el("button", { className: "btn", textContent: "Recompute the root" });
  const verifyAction = actionButton(verifyButton);
  const verifyResult = el("div", { className: "result" });
  const verifyCard = card(
    "Verify the split yourself",
    el("p", {
      className: "sub",
      textContent:
        "The operator publishes only a Merkle root. Your browser reads the LP token history from the chain, " +
        "rebuilds the split and the root, and compares it with the one stored in the campaign.",
    }),
    el("div", { className: "actions left" }, [verifyButton, evidenceButton]),
    verifyResult,
  );

  const claimInput = el("input", { type: "text", className: "field mono", placeholder: "Paste a claim transaction hash", spellcheck: false, ariaLabel: "Claim transaction hash" });
  const claimCheckButton = el("button", { className: "btn", textContent: "Check this claim" });
  const claimCheckAction = actionButton(claimCheckButton);
  const trackedActions = [claimAction, verifyAction, claimCheckAction, publishAction];
  const claimCheckResult = el("div", { className: "result" });
  const claimCheckCard = card(
    "Check a real claim",
    el("p", {
      className: "sub",
      textContent:
        "Paste the hash of a claim transaction. The page reads it from the chain and checks that it spent this campaign, " +
        "paid the right holder and carried the receipt.",
    }),
    el("div", { className: "inline" }, [claimInput, claimCheckButton]),
    claimCheckResult,
  );

  const activityList = el("ul", { className: "activity" });
  const activityCard = card("Campaign activity", activityList);

  const walletDialog = el("dialog");
  const onChainState = el("dl", { className: "kv-list" });

  app.append(
    el("header", { className: "topbar" }, [
      el("div", { className: "brand" }, [
        el("div", { className: "brand-mark" }, [el("span"), el("span"), el("span")]),
        "reward-proof",
      ]),
      el("span", { className: "pill plain", textContent: "Cardano preprod" }),
      el("div", { className: "spacer" }),
      connectButton,
    ]),
    el("main", { className: "page" }, [
      el("div", { className: "above-fold" }, [
      el("section", { className: "hero campaign-hero" }, [
        statusPill,
        title,
        lead,
        el("div", { className: "actions" }, [primaryButton, contractLink]),
        el("div", { className: "freshness-row" }, [freshness, refresh]),
        loadError,
      ]),
      campaignBar,
      pendingBanner,
      el("section", { className: "panel stats" }, [
        el("div", { className: "stats-phase" }, [stepsList, phaseProgress]),
        el("div", { className: "stats-amount" }, [
          el("div", { className: "label", textContent: "Still to claim" }),
          bigNumber,
          subLine,
          bar,
          progressLine,
          budgetLegend,
        ]),
        el("div", { className: "timers" }, [
          el("div", { className: "timer" }, [
            el("div", { className: "label", textContent: "Dispute window" }),
            disputeValue,
            disputeNote,
          ]),
          el("div", { className: "timer" }, [
            el("div", { className: "label", textContent: "Claim deadline" }),
            deadlineValue,
            deadlineNote,
          ]),
          el("div", { className: "timer" }, [
            el("div", { className: "label", textContent: "Who publishes the split" }),
            operatorValue,
          ]),
        ]),
      ]),
      ]),
      el("div", { className: "columns" }, [
        card(
          "Rewards",
          attributionBadge,
          el("div", { className: "table-wrap" }, [
            el("table", {}, [
              el("thead", {}, [
                el("tr", {}, [
                  el("th", { textContent: "#" }),
                  el("th", { textContent: "Holder" }),
                  lpTimeHead,
                  el("th", { className: "num", textContent: "Share" }),
                  el("th", { className: "num", textContent: "Reward" }),
                  el("th", { className: "num", textContent: "Status" }),
                ]),
              ]),
              rewardsBody,
            ]),
          ]),
          rewardsNote,
        ),
        el("div", { className: "stack" }, [
          el("section", { className: "card mine" }, [el("h2", { textContent: "Your reward" }), mineBody, claimButton, claimHint, disputeControls, mineResult]),
          disputesCard,
          sponsorCard,
          operatorCard,
        ]),
      ]),
      el("div", { className: "tech-sections" }, [
        el("div", { className: "tech-intro" }, [
          el("h2", { textContent: "The proof behind these numbers" }),
          el("p", { className: "hint", textContent: "Nothing above asks you to trust the operator. Open any section to check it yourself." }),
        ]),
        techSection("split", "How the split was computed", "Your browser rebuilds every share from public LP history and checks it against the proof stored on-chain.", [
          computedCard,
          verifyCard,
        ]),
        techSection("check-claim", "Check a real claim", "Paste any claim transaction and see the contract rules it passed.", [claimCheckCard]),
        techSection("settings", "Protocol settings", "Who can publish the split, the shards that allow parallel claims, and how rewards are weighted.", [
          el("section", { className: "card" }, [
            el("h2", { textContent: "Who can publish the split" }),
            el("p", { className: "hint", textContent: "The contract accepts a split only with the operator's signature. A quorum operator needs enough signer keys; each key is a 28-byte hash." }),
            operatorNote,
            operatorSigners,
          ]),
          el("section", { className: "card" }, [
            el("h2", { textContent: "Shards and weighting" }),
            el("p", { className: "hint", textContent: "The budget is split across shard outputs so many holders can claim in the same block." }),
            shardLine,
            attributionBadge,
          ]),
        ]),
        techSection("on-chain", "On-chain details", "The raw values the contract keeps for this campaign, and every transaction it has seen.", [
          el("section", { className: "card" }, [
            el("h2", { textContent: "Campaign state" }),
            el("p", { className: "hint", textContent: "The Merkle root is a 32-byte fingerprint of the whole split. The bitmap has one bit per holder, set when they claim." }),
            onChainState,
          ]),
          activityCard,
        ]),
      ]),
    ]),
    el("footer", {}, [
      el("span", { textContent: "Built on Cardano preprod with Aiken and MeshJS." }),
      link("Source code", "https://github.com/rodrigo-p-retacchi/reward-proof"),
    ]),
    walletDialog,
  );

  const sections = [...app.querySelectorAll<HTMLDetailsElement>("details.tech-section")];
  function sectionsInHash(): void {
    const open = readOpenSections(location.hash);
    for (const details of sections) details.open = open.has(details.dataset.section as SectionId);
  }
  function saveSections(): void {
    const open = new Set(sections.filter((details) => details.open).map((details) => details.dataset.section as SectionId));
    const next = writeOpenSections(location.hash, open);
    if (next !== location.hash) history.replaceState(null, "", `${location.pathname}${location.search}${next}`);
  }
  function openSection(id: SectionId): void {
    const details = sections.find((node) => node.dataset.section === id);
    if (details && !details.open) {
      details.open = true;
      saveSections();
    }
  }
  for (const details of sections) details.addEventListener("toggle", saveSections);
  sectionsInHash();
  const onHash = (): void => sectionsInHash();
  window.addEventListener("hashchange", onHash);
  for (const target of [claimButton, verifyButton, publishButton, refundButton]) {
    new MutationObserver(() => {
      if (primaryTarget === target) renderPrimary();
    }).observe(target, { attributes: true, attributeFilter: ["data-stage", "disabled", "aria-busy"], childList: true, subtree: true, characterData: true });
  }

  function showLoading(target: HTMLElement, text: string): void {
    target.className = "result loading";
    target.replaceChildren(text);
  }

  function showError(target: HTMLElement, error: unknown): void {
    target.className = "result error";
    target.replaceChildren(readableError(error));
  }

  function checkButton(txHash: string): HTMLButtonElement {
    const button = el("button", { className: "btn secondary small copy", textContent: "Check" });
    button.addEventListener("click", () => {
      claimInput.value = txHash;
      openSection("check-claim");
      claimCheckCard.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      void runClaimCheck();
    });
    return button;
  }

  function copyButton(text: string, label = "Copy"): HTMLButtonElement {
    const button = el("button", { className: "btn secondary small copy", textContent: label, title: "Copy to the clipboard" });
    button.addEventListener("click", () => {
      void navigator.clipboard.writeText(text).then(
        () => (button.textContent = "Copied"),
        () => (button.textContent = "Copy failed"),
      );
    });
    return button;
  }

  function showTx(target: HTMLElement, label: string, txHash: string): void {
    target.className = "result success";
    const check = el("button", { className: "btn secondary small inline-action", textContent: "Check this transaction" });
    check.addEventListener("click", () => {
      claimInput.value = txHash;
      openSection("check-claim");
      claimCheckCard.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      void runClaimCheck();
    });
    target.replaceChildren(
      `${label} `,
      link("View the transaction", explorerTxUrl(txHash)),
      el("div", { className: "tx-hash" }, [hashChip(txHash, { href: explorerTxUrl(txHash), what: "transaction hash" })]),
      el("div", { className: "actions left" }, [check]),
    );
    claimInput.value = txHash;
  }

  let earlyCampaign: Overview["campaign"] | null = null;
  let generation = 0;
  let selectedId: string | null = null;
  let loading: Promise<void> | null = null;

  function syncCampaignUrl(campaignId: string): void {
    const params = new URLSearchParams(location.search);
    if (params.get("campaign") === campaignId) return;
    params.set("campaign", campaignId);
    const query = params.toString();
    history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
  }

  const initialUrlCampaign = new URLSearchParams(location.search).get("campaign")?.trim() || null;
  if (initialUrlCampaign && client.selectCampaign) {
    client.selectCampaign(initialUrlCampaign);
  }

  function loadOverview(fresh = false): Promise<void> {
    if (fresh && loading) return loading.then(() => loadOverview());
    const requestGeneration = generation;
    loading ??= (async () => {
      try {
        const next = await client.getOverview(campaign => {
          if (generation !== requestGeneration || state.overview || (selectedId && campaign.id !== selectedId)) return;
          earlyCampaign = campaign;
          renderLive();
        });
        if (generation !== requestGeneration || (selectedId && next.campaign.id !== selectedId)) return;
        if (state.overview?.outputRef !== next.outputRef) {
          verifyResult.replaceChildren();
          claimCheckResult.replaceChildren();
          if (!verifyAction.isBusy()) verifyAction.reset();
          if (!claimCheckAction.isBusy()) claimCheckAction.reset();
        }
        state.overview = next;
        updatedAt = clock();
        state.loadError = null;
      } catch (error) {
        if (generation !== requestGeneration) return;
        state.overview = null;
        earlyCampaign = null;
        updatedAt = null;
        state.loadError = readableError(error);
        for (const result of [verifyResult, claimCheckResult]) result.replaceChildren();
      } finally {
        if (generation === requestGeneration) loading = null;
      }
      renderData();
      renderLive();
    })();
    return loading;
  }

  function render(): void {
    renderData();
    renderLive();
  }

  async function run(name: ActionName, target: HTMLElement, task: () => Promise<void>): Promise<void> {
    if (state.busy) return;
    state.busy = name;
    renderLive();
    try {
      await task();
    } catch (error) {
      showError(target, error);
    } finally {
      state.busy = null;
      if (name === "claim" || name === "publish" || name === "veto" || name === "refund" || name === "dispute" || name === "resolve-dispute") {
        await loadOverview(true);
      } else if (state.overview === null || state.loadError !== null) {
        await loadOverview();
      } else {
        render();
      }
    }
  }

  function txAction(
    name: ActionName,
    target: HTMLElement,
    label: string,
    send: () => Promise<string>,
    action?: ActionButton,
    confirm?: (hash: string, update: (n: number, blockTime?: number) => void) => Promise<void>,
  ): () => void {
    return () =>
      void run(name, target, async () => {
        action?.set("reading");
        showLoading(target, "Preparing the transaction…");
        client.onProgress = (message) => showLoading(target, message);
        client.onStage = (stage, detail) => action?.set(stage, detail);
        try {
          const hash = await send();
          if (confirm) {
            action?.set("waiting");
            showTx(target, "Submitted.", hash);
            target.className = "result loading";
            const confirmation = el("div", { ariaLive: "polite", textContent: "Waiting for block" });
            target.append(confirmation);
            await confirm(hash, (n, blockTime) => {
              confirmation.textContent = n ? `Confirming (${n}/3)` : "Waiting for block";
              action?.set(n ? "confirming" : "waiting", "", n, blockTime);
            });
          }
          action?.set("done");
          showTx(target, label, hash);
        } catch (error) {
          action?.set("failed");
          throw error;
        } finally {
          client.onProgress = undefined;
          client.onStage = undefined;
        }
      });
  }

  claimButton.addEventListener(
    "click",
    txAction("claim", mineResult, "Reward claimed.", () => client.claim(), claimAction, client.confirmClaim ? (hash, update) => client.confirmClaim!(hash, update) : undefined),
  );
  publishButton.addEventListener(
    "click",
    txAction(
      "publish",
      operatorResult,
      "Root published.",
      () => client.publishRoot!([...selectedCosigners]),
      publishAction,
      client.confirmPublish ? (hash, update) => client.confirmPublish!(hash, update) : undefined,
    ),
  );
  vetoButton.addEventListener("click", txAction("veto", sponsorResult, "Root vetoed.", () => client.veto()));
  refundButton.addEventListener("click", txAction("refund", sponsorResult, "Budget refunded.", () => client.refund()));
  disputeButton.addEventListener(
    "click",
    txAction("dispute", disputeResult, "Dispute opened.", () => client.openDispute!(disputeReasonInput.value)),
  );

  function runVerify(): void {
    void run("verify", verifyResult, async () => {
      verifyAction.set("reading");
      showLoading(verifyResult, "Reading the chain and recomputing the root…");
      try {
        const { published, recomputed, matches, leaves, publishedLeaves, publishedTotal, computedTotal, breakdown } = await client.verifyRoot();
        const attribution = state.overview?.attribution;
        const unit = state.overview?.campaign.rewardUnit ?? "lovelace";
        verifyResult.className = `result ${matches ? "ok success" : "bad error"}`;
        verifyResult.replaceChildren(
          el("div", { className: "verdict" }, [
            el("span", { className: "icon", textContent: matches ? "✓" : "✕" }),
            matches ? "The published root matches" : "The published split differs",
          ]),
          el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Published on chain" }), hashChip(published, { what: "published root" })]),
          el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Recomputed in your browser" }), hashChip(recomputed, { what: "recomputed root" })]),
          ...(publishedTotal === undefined || computedTotal === undefined ? [] : [el("p", { textContent: `Amount on chain / recomputed: ${publishedTotal} / ${computedTotal} in base units` })]),
          ...(leaves !== undefined && publishedLeaves !== undefined
            ? [el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Leaves on chain / recomputed" }), el("span", { textContent: `${publishedLeaves} / ${leaves}` })])]
            : []),
          ...(attribution
            ? [el("p", { className: "hint", textContent: `Built from ${attribution.events} LP token events (slots ${attribution.fromSlot} to ${attribution.toSlot}).` })]
            : []),
          ...(breakdown && breakdown.length > 0
            ? (() => {
                const weighted = breakdown.some((r) => r.weight !== undefined);
                return [
                  el("div", { className: "table-wrap breakdown-wrap" }, [
                    el("table", { className: "breakdown" }, [
                      el("thead", {}, [
                        el("tr", {}, [
                          el("th", { textContent: "Holder" }),
                          el("th", { className: "num", textContent: "Minted" }),
                          el("th", { className: "num", textContent: "Burned" }),
                          el("th", { className: "num", textContent: "Out" }),
                          el("th", { className: "num", textContent: "In" }),
                          el("th", { className: "num", textContent: "Net LP" }),
                          ...(weighted ? [el("th", { className: "num", textContent: "LP × time" })] : []),
                          el("th", { className: "num", textContent: "Reward" }),
                        ]),
                      ]),
                      el(
                        "tbody",
                        {},
                        breakdown.map((row) =>
                          el("tr", { className: row.eligible ? "" : "ineligible" }, [
                            el("td", {}, [link(shorten(row.address, 12, 6), explorerAddressUrl(row.address), "hash")]),
                            el("td", { className: "num mono", textContent: row.minted.toString() }),
                            el("td", { className: "num mono", textContent: row.burned.toString() }),
                            el("td", { className: "num mono", textContent: row.transferredOut.toString() }),
                            el("td", { className: "num mono", textContent: (row.transferredIn ?? 0n).toString() }),
                            el("td", { className: "num mono", textContent: row.net.toString() }),
                            ...(weighted ? [el("td", { className: "num mono", textContent: formatBigInt(row.weight ?? 0n) })] : []),
                            el("td", { className: "num mono", textContent: row.eligible ? amountText(row.amount, unit) : "0" }),
                          ]),
                        ),
                      ),
                    ]),
                  ]),
                  el("p", {
                    className: "hint",
                    textContent: "Outgoing LP transfers (Out) reduce the sender's share; incoming transfers (In) earn no reward.",
                  }),
                ];
              })()
            : []),
        );
        verifyAction.set("done", matches ? "Matched" : "Mismatch");
      } catch (error) {
        verifyAction.set("failed");
        throw error;
      }
    });
  }

  verifyButton.addEventListener("click", runVerify);
  verifyHero.addEventListener("click", () => {
    openSection("split");
    verifyCard.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    runVerify();
  });

  async function runClaimCheck(): Promise<void> {
    const hash = claimInput.value;
    void run("check-claim", claimCheckResult, async () => {
      claimCheckAction.set("reading");
      showLoading(claimCheckResult, "Reading the transaction from the chain…");
      try {
        const found = await client.verifyClaim(hash);
        const evidence = await makeEvidence("reward-proof.claim.v1", {
          campaignId: found.campaignId,
          txHash: found.txHash,
          leaf: found.index,
          holder: found.holder,
          amount: found.amount,
          paid: found.paid,
          receipt: found.receipt,
          blockHash: found.blockHash,
          blockHeight: found.blockHeight,
          checks: found.checks,
        });
        const valid = found.checks.every((check) => check.passed || check.optional);
        const unit = found.rewardUnit ?? state.overview?.campaign.rewardUnit ?? "lovelace";
        const save = el("button", { className: "btn secondary small", textContent: "Download evidence" });
        save.addEventListener("click", () => downloadText(`claim-${found.txHash.slice(0, 12)}.json`, evidenceJson(evidence)));
        claimCheckResult.className = `result ${valid ? "ok success" : "bad error"}`;
        claimCheckResult.replaceChildren(
          el("div", { className: "verdict" }, [
            el("span", { className: "icon", textContent: valid ? "✓" : "✕" }),
            valid ? "Valid claim" : "Some checks failed",
          ]),
          el(
            "ul",
            { className: "checks" },
            found.checks.map((check) => el("li", { className: check.passed ? "pass" : check.optional ? "note" : "fail", textContent: `${check.passed ? "✓" : check.optional ? "–" : "✕"} ${check.label}` })),
          ),
          el("p", { textContent: `Paid ${amountText(found.paid, unit)} · expected ${amountText(found.amount, unit)}` }),
          ...(found.receipt ? [link("Claim receipt", `https://preprod.cardanoscan.io/token/${found.receipt}`)] : []),
          el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Holder" }), link(shorten(found.holder, 18, 10), explorerAddressUrl(found.holder), "hash")]),
          el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Leaf and amount" }), el("span", { className: "mono", textContent: `#${found.index} · ${amountText(found.amount, unit)}` })]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: `Block ${found.blockHeight} · ${found.confirmations} confirmations · ${formatDateTime(found.time)}` }),
            link(shorten(found.txHash, 12, 8), explorerTxUrl(found.txHash), "hash"),
          ]),
          el("div", { className: "kv" }, [el("span", { className: "label", textContent: "Evidence fingerprint (SHA-256)" }), hashChip(evidence.fingerprint, { what: "evidence fingerprint" })]),
          save,
        );
        claimCheckAction.set("done", valid ? "Verified" : "Checks failed");
      } catch (error) {
        claimCheckAction.set("failed");
        throw error;
      }
    });
  }

  claimCheckButton.addEventListener("click", () => void runClaimCheck());
  claimInput.addEventListener("input", () => {
    if (!claimCheckAction.isBusy()) claimCheckAction.reset();
  });
  claimInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void runClaimCheck();
  });

  evidenceButton.addEventListener("click", () => {
    const overview = state.overview;
    if (!overview) return;
    void makeEvidence("reward-proof.campaign.v1", {
      campaignId: overview.campaign.id,
      contractAddress: overview.contractAddress,
      root: overview.campaign.root,
      totalAmount: overview.total,
      claimDeadline: overview.campaign.claimDeadline,
      rewards: overview.rewards.map((row) => ({ index: row.index, address: row.address, amount: row.amount, claimed: row.claimed })),
      transactions: overview.activity.map((row) => ({ txHash: row.txHash, step: row.label })),
      attribution: overview.attribution,
    }).then((evidence) => downloadText(`campaign-${overview.campaign.id.slice(0, 12)}.json`, evidenceJson(evidence)));
  });

  function connect(walletId: string): void {
    walletDialog.close();
    void run("connect", mineResult, async () => {
      showLoading(mineResult, "Connecting…");
      state.address = await client.connect(walletId);
      state.walletId = walletId;
      selectedCosigners.delete(walletId);
      cosignersForWallet = null;
      rememberWallet(localStorage, walletId);
      mineResult.className = "result";
      mineResult.replaceChildren();
    });
  }

  async function openWallets(): Promise<void> {
    let wallets: { id: string; name: string; icon: string }[] = [];
    let failure: string | null = null;
    try {
      wallets = await listWallets();
    } catch (error) {
      failure = readableError(error);
    }
    const choices = wallets.map((wallet) => {
      const button = el("button", { className: "btn secondary" }, [el("img", { src: walletIcon(wallet.icon), alt: "" }), wallet.name]);
      button.addEventListener("click", () => connect(wallet.id));
      return button;
    });
    const close = el("button", { className: "btn secondary small", textContent: "Cancel" });
    close.addEventListener("click", () => walletDialog.close());
    walletDialog.replaceChildren(
      el("h2", { textContent: "Choose a wallet" }),
      el("div", { className: "wallet-list" }, choices),
      ...(choices.length === 0
        ? [el("p", { className: "hint", textContent: failure ?? "No CIP-30 wallet found. Install Eternl or Lace, set it to preprod and reload." })]
        : []),
      el("div", { className: "dialog-actions" }, [close]),
    );
    walletDialog.showModal();
  }

  connectButton.addEventListener("click", () => {
    if (state.busy !== null) return;
    if (state.address === null) {
      void openWallets();
      return;
    }
    client.disconnect();
    forgetWallet(localStorage);
    state.address = null;
    state.walletId = null;
    selectedCosigners.clear();
    cosignersForWallet = null;
    mineResult.className = "result";
    mineResult.replaceChildren();
    operatorResult.className = "result";
    operatorResult.replaceChildren();
    for (const action of [claimAction, publishAction]) action.reset();
    renderData();
    renderLive();
  });

  async function restoreWallet(): Promise<void> {
    const walletId = recalledWallet(localStorage);
    if (walletId === null) return;
    const wallet = await findWallet(walletId, listWallets).catch(() => null);
    if (wallet === null) return;
    // Wallets can take a while to answer after a reload or while they sync. Keep the choice
    // remembered either way, so a slow answer never looks like the wallet was disconnected.
    if (!(await isWalletEnabled(wallet.id, 15_000))) return;
    state.busy = "connect";
    renderLive();
    try {
      state.address = await client.connect(wallet.id);
      state.walletId = wallet.id;
      selectedCosigners.delete(wallet.id);
      cosignersForWallet = null;
    } catch (error) {
      showError(mineResult, error);
      forgetWallet(localStorage);
    } finally {
      state.busy = null;
      renderData();
      renderLive();
    }
  }

  async function refreshCosigners(walletId: string): Promise<void> {
    cosignersForWallet = walletId;
    const wallets = await listWallets().catch(() => []);
    if (state.walletId !== walletId) return;
    const others = wallets.filter((w) => w.id !== walletId);
    if (others.length === 0) {
      cosignerList.replaceChildren(el("p", { className: "hint", textContent: "Install another CIP-30 wallet to cosign in the browser, or publish from the CLI." }));
      return;
    }
    cosignerList.replaceChildren(
      ...others.map((wallet) => {
        const input = el("input", { type: "checkbox", checked: selectedCosigners.has(wallet.id) });
        input.addEventListener("change", () => {
          if (input.checked) selectedCosigners.add(wallet.id);
          else selectedCosigners.delete(wallet.id);
        });
        return el("label", { className: "cosigner-option" }, [input, wallet.name]);
      }),
    );
  }

  function amountText(amount: bigint, unit: string): string {
    return unit === "lovelace" ? `${formatAda(amount)} ADA` : `${amount.toString()} ${unit.slice(-8)}`;
  }

  campaignSelect.addEventListener("change", () => {
    if (!client.selectCampaign || state.busy) return;
    generation++;
    selectedId = campaignSelect.value;
    loading = null;
    state.overview = null;
    earlyCampaign = null;
    updatedAt = null;
    state.loadError = null;
    client.selectCampaign(selectedId);
    syncCampaignUrl(selectedId);
    render();
    for (const box of [verifyResult, claimCheckResult, mineResult, sponsorResult, operatorResult, disputeResult]) {
      box.className = "result";
      box.replaceChildren();
    }
    for (const action of trackedActions) action.reset();
    void loadOverview(true);
  });

  function renderData(): void {
    const overview = state.overview;
    loadError.className = state.loadError ? "result error" : "result";
    for (const old of app.querySelectorAll(".read-error")) old.remove();
    if (state.loadError) {
      for (const section of app.querySelectorAll(".stats, .card")) {
        const retry = el("button", {className:"btn secondary small", textContent:"Retry"});
        retry.onclick = () => void loadOverview();
        section.append(el("div", {className:"read-error", role:"status"}, ["Campaign data unavailable. ", retry]));
      }
    }
    loadError.replaceChildren(state.loadError ? `Could not load the campaign. ${state.loadError}` : "");
    if (!overview) return;

    const choices = overview.campaigns ?? [];
    campaignBar.hidden = choices.length <= 1 || !client.selectCampaign;
    if (!campaignBar.hidden) {
      // Campaigns found on chain share a generic name; add the start of the id so they can be told apart.
      const names = choices.map((choice) => campaignOptionText(choice.label));
      const repeated = (name: string) => names.filter((other) => other === name).length > 1;
      campaignSelect.replaceChildren(
        ...choices.map((choice, i) =>
          el("option", {
            value: choice.id,
            textContent: repeated(names[i]!) ? `${names[i]} · ${choice.id.slice(0, 6)}` : names[i]!,
            title: `Campaign id ${choice.id}`,
            selected: choice.id === overview.campaign.id,
          }),
        ),
      );
      campaignSelect.value = overview.campaign.id;
      if (selectedId !== null || initialUrlCampaign !== null) {
        syncCampaignUrl(overview.campaign.id);
      }
    }

    const pendingList = overview.pendingDeploys ?? [];
    pendingBanner.hidden = pendingList.length === 0;
    if (pendingList.length > 0) {
      pendingBanner.replaceChildren(
        ...pendingList.map((item) =>
          el("div", { className: "pending-deploy-item" }, [
            el("div", { className: "pending-deploy-head" }, [
              el("strong", { textContent: item.label }),
              el("span", { className: "pill warning", textContent: "Waiting for confirmation…" }),
              link(shorten(item.txHash, 10, 8), explorerTxUrl(item.txHash), "hash"),
            ]),
            el("div", { className: "pending-deploy-cmd" }, [
              el("span", { className: "label", textContent: "Record in the repo:" }),
              el("code", { className: "deploy-cmd mono", textContent: item.command }),
              copyButton(item.command, "Copy command"),
            ]),
          ]),
        ),
      );
    }

    contractLink.href = overview.outputRef ? explorerTxUrl(overview.outputRef.split("#")[0]!) : explorerAddressUrl(overview.contractAddress);
    contractLink.textContent = overview.outputRef ? "View on-chain campaign" : "View the contract";
    contractLink.title = overview.outputRef ? `Campaign output ${overview.outputRef}` : overview.contractAddress;
    const myKeys = state.address ? addressKeys(state.address) : null;
    const isMine = (row: { pkh: string; skh: string }) => myKeys !== null && row.pkh === myKeys.pkh && row.skh === myKeys.skh;
    const unit = overview.campaign.rewardUnit;
    const total = overview.rewards.reduce((sum, row) => sum + row.amount, 0n);
    const version = overview.attribution?.version ?? 1;
    const isV2 = version === 2;
    const totalWeight = overview.rewards.reduce((sum, row) => sum + (row.weight ?? 0n), 0n);
    attributionBadge.textContent = isV2
      ? "Attribution v2: rewards weighted by LP held × time held"
      : "Attribution v1: rewards weighted by net LP minted";
    const claimedBits = overview.rewards.filter((row) => row.claimed).length;
    const stateRow = (name: string, value: Node | string) => [el("dt", { className: "label", textContent: name }), el("dd", {}, [value])];
    onChainState.replaceChildren(
      ...stateRow("Merkle root", overview.campaign.root ? hashChip(overview.campaign.root, { what: "Merkle root" }) : "Not published yet"),
      ...stateRow("Datum phase", overview.campaign.phase),
      ...stateRow("Claimed bitmap", `${claimedBits} of ${overview.rewards.length} bits set`),
      ...stateRow("Vetoes used", `${overview.campaign.vetoes} of ${overview.campaign.maxVetoes}`),
      ...stateRow("Balance (lovelace)", overview.campaign.balance.toString()),
    );
    lpTimeHead.hidden = !isV2;

    rewardsBody.replaceChildren(
      ...overview.rewards.map((row) => {
        const weight = row.weight ?? 0n;
        const barSpan = el("span");
        barSpan.style.width = shareWidth(weight, totalWeight);
        return el("tr", {}, [
          el("td", { className: "mono", textContent: String(row.index) }),
          el("td", {}, [
            link(shorten(row.address, 14, 8), explorerAddressUrl(row.address), "hash"),
            ...(isMine(row) ? [el("span", { className: "you", textContent: "You" })] : []),
          ]),
          ...(isV2
            ? [
                el("td", { className: "num mono" }, [
                  el("div", { className: "lp-time-cell" }, [
                    el("span", { textContent: formatBigInt(weight) }),
                    el("span", { className: "lp-bar", role: "img", ariaLabel: `${formatShare(weight, totalWeight)} of eligible LP × time` }, [barSpan]),
                  ]),
                ]),
              ]
            : []),
          el("td", { className: "num mono", textContent: isV2 && totalWeight > 0n ? formatShare(weight, totalWeight) : formatShare(row.amount, total) }),
          el("td", { className: "num mono", textContent: amountText(row.amount, unit) }),
          el("td", { className: `num ${row.claimed ? "status-claimed" : "status-open"}`, textContent: overview.campaign.root === null ? "Awaiting root" : row.claimed ? "Claimed" : "Unclaimed" }),
        ]);
      }),
    );
    const foldedCount =
      overview.attribution?.foldedCount ??
      (overview.attribution?.breakdown?.filter((entry) => entry.folded).length ?? 0);
    const minReward = overview.attribution?.minRewardPerLeaf;
    const foldedClause =
      foldedCount > 0
        ? ` ${foldedCount} ${foldedCount === 1 ? "holder" : "holders"} below ${minReward !== undefined ? amountText(minReward, unit) : "the minimum"} ${foldedCount === 1 ? "was" : "were"} folded into eligible rewards, because every Cardano payment must carry about 1.5 ADA (the network's 1.5 ADA min UTxO).`
        : minReward !== undefined && minReward > 0n
          ? ` Minimum reward per holder: ${amountText(minReward, unit)}, so every payment clears the network's 1.5 ADA min UTxO. No holder was below it.`
          : "";
    rewardsNote.textContent =
      overview.rewards.length === 0
        ? `No rewards to show yet.${foldedClause}`
        : `Computed from public LP history. The status column shows who has already claimed.${foldedClause}`;

    const sampleBreakdown = overview.attribution?.breakdown?.find((entry) => entry.eligible) ?? overview.attribution?.breakdown?.[0];
    const sampleReward = overview.rewards[0];
    if (sampleBreakdown && overview.attribution) {
      computedCard.hidden = false;
      const fromSlot = BigInt(overview.attribution.fromSlot);
      const toSlot = BigInt(overview.attribution.toSlot);
      const windowSlots = toSlot >= fromSlot ? toSlot - fromSlot + 1n : 0n;
      const totalNet = (overview.attribution.breakdown ?? []).reduce((sum, entry) => sum + (entry.eligible ? entry.net : 0n), 0n);
      const sampleWeight = sampleBreakdown.weight ?? sampleBreakdown.net;
      const sampleSlots = sampleBreakdown.slotsHeld;
      const denom = isV2 ? totalWeight : totalNet;
      const share = formatShare(sampleWeight, denom);
      computedBody.replaceChildren(
        el("p", {
          className: "sub",
          textContent: isV2
            ? `Rule v2 weights each holder's counted LP by the number of slots held inside [${overview.attribution.fromSlot}, ${overview.attribution.toSlot}].`
            : `Rule v1 splits the budget by net minted LP inside [${overview.attribution.fromSlot}, ${overview.attribution.toSlot}] (minted − burned − outgoing transfers).`,
        }),
        el("div", { className: "computed-grid" }, [
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Worked example (holder #0)" }),
            link(shorten(sampleBreakdown.address, 14, 8), explorerAddressUrl(sampleBreakdown.address), "hash"),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Counted LP" }),
            el("span", {
              className: "num-text",
              textContent: `${formatBigInt(sampleBreakdown.net)} LP (${formatBigInt(sampleBreakdown.minted)} minted − ${formatBigInt(sampleBreakdown.burned)} burned − ${formatBigInt(sampleBreakdown.transferredOut)} out)`,
            }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Slots held" }),
            el("span", { className: "num-text", textContent: sampleSlots === undefined ? "Duration is not used by v1" : `${formatBigInt(sampleSlots)} of ${formatBigInt(windowSlots)} slots` }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: isV2 ? "Weight (LP × slots)" : "Weight (net LP)" }),
            el("span", { className: "mono", textContent: `${formatBigInt(sampleWeight)} / ${formatBigInt(denom)}` }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Share" }),
            el("span", {
              className: "mono",
              textContent: `${share} → ${amountText(sampleBreakdown.amount, unit)}`,
            }),
          ]),
        ]),
      );
    } else if (sampleReward && isV2 && sampleReward.weight !== undefined) {
      computedCard.hidden = false;
      const slotsHeld = sampleReward.slotsHeld ?? 0n;
      const approxLp = slotsHeld > 0n ? sampleReward.weight / slotsHeld : 0n;
      computedBody.replaceChildren(
        el("div", { className: "computed-grid" }, [
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Worked example (holder #0)" }),
            link(shorten(sampleReward.address, 14, 8), explorerAddressUrl(sampleReward.address), "hash"),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "LP" }),
            el("span", { className: "mono", textContent: `${formatBigInt(approxLp)} LP` }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Slots held" }),
            el("span", { className: "mono", textContent: `${formatBigInt(slotsHeld)} slots` }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Weight (LP × slots)" }),
            el("span", { className: "mono", textContent: `${formatBigInt(sampleReward.weight)} / ${formatBigInt(totalWeight)}` }),
          ]),
          el("div", { className: "kv" }, [
            el("span", { className: "label", textContent: "Share" }),
            el("span", { className: "mono", textContent: `${formatShare(sampleReward.weight, totalWeight)} → ${amountText(sampleReward.amount, unit)}` }),
          ]),
        ]),
      );
    } else {
      computedCard.hidden = true;
    }

    if (overview.attribution && !computedCard.hidden) {
      const details = el("details", {}, [el("summary", { textContent: "Attribution inputs" })]);
      details.append(link("LP asset", `https://preprod.cardanoscan.io/token/${overview.attribution.lpUnit}`),
        el("p", {textContent: overview.attribution.includeTransfers === false ? "Mint and burn transactions only" : "Includes outgoing transfers"}));
      if (overview.campaignUnit) details.append(link("Campaign NFT", `https://preprod.cardanoscan.io/token/${overview.campaignUnit}`));
      for (const hash of overview.attribution.eventHashes ?? []) details.append(link(shorten(hash), explorerTxUrl(hash)), " ");
      const compare = el("button", {className:"btn secondary small", textContent:"Check this split against the root", disabled: !overview.campaign.root});
      compare.onclick = () => verifyHero.click();
      computedBody.append(details, compare);
    }
    const quorumSigners = overview.operator.quorumSigners ?? [];
    const signerTag = (hash: string) => {
      const idx = quorumSigners.indexOf(hash);
      return idx >= 0 ? `S${idx + 1} (${shorten(hash, 6, 4)})` : shorten(hash, 6, 4);
    };
    const signersText = (signed: string[]) => {
      const approved = `Approved by ${signed.map(signerTag).join(", ")}`;
      const signedSet = new Set(signed);
      const missing = quorumSigners.filter((hash) => !signedSet.has(hash));
      return missing.length > 0 ? `${approved} · ${missing.map(signerTag).join(", ")} did not sign` : approved;
    };

    activityList.replaceChildren(
      ...[...overview.activity].reverse().map((row) =>
        el("li", {}, [
          el("span", { className: "when", textContent: formatDateTime(row.time) }),
          el("span", { className: "what", textContent: row.label }),
          ...(row.signers && row.signers.length > 0
            ? [
                el("span", {
                  className: "signers-note",
                  textContent: signersText(row.signers),
                }),
              ]
            : row.label === "Root published" && overview.operator.kind === "script" ? ["Signers not available"] : []),
          link(shorten(row.txHash, 8, 6), explorerTxUrl(row.txHash), "hash"),
          copyButton(row.txHash),
          ...(row.label.startsWith("Reward claimed") ? [checkButton(row.txHash)] : []),
        ]),
      ),
    );
    if (overview.historyStatus === "unavailable" || overview.historyStatus === "partial") {
      const retry = el("button", { className: "btn secondary small", textContent: "Retry" });
      retry.onclick = () => void loadOverview();
      activityList.prepend(el("li", {}, [overview.historyStatus === "partial" ? `Partial history (${overview.activity.length} loaded)` : "History unavailable, retry", retry]));
    } else if (!overview.activity.length) activityList.replaceChildren(el("li", { textContent: "No activity yet" }));
  }

  function applyAvailability(button: HTMLButtonElement, hint: HTMLElement, availability: Availability, extra?: string): void {
    const reason = !availability.allowed ? availability.reason : extra;
    button.disabled = state.busy !== null || reason !== undefined;
    hint.textContent = reason ?? "";
  }

  function renderLive(): void {
    const now = clock();
    const overview = state.overview;
    const busy = state.busy !== null;
    for (const action of trackedActions) action.tick(now);

    connectButton.textContent = state.address ? shorten(state.address, 12, 6) : "Connect wallet";
    connectButton.title = state.address ? "Click to disconnect" : "";
    connectButton.disabled = busy && state.address === null;
    verifyButton.disabled = busy || overview?.campaign.root == null;
    evidenceButton.disabled = overview === null;
    claimCheckButton.disabled = busy;
    verifyHero.disabled = busy || overview?.campaign.root == null;

    freshness.textContent = updatedAt === null ? "" : `Updated ${Math.max(0, Math.floor((now - updatedAt) / 1000))} s ago`;
    refresh.disabled = busy;
    campaignSelect.disabled = busy;
    if (!overview) {
      statusPill.textContent = state.loadError ? "Campaign unavailable" : "Loading campaign…";
      bigNumber.className = "big skeleton";
      bigNumber.textContent = "…";
      lead.textContent = defaultLead;
      for (const node of [disputeValue, deadlineValue, operatorValue]) node.textContent = "…";
      for (const node of [subLine, budgetLegend, progressLine, shardLine, disputeNote, deadlineNote, operatorNote, operatorSigners, rewardsBody, rewardsNote, activityList]) node.replaceChildren();
      shardLine.hidden = true;
      computedCard.hidden = true;
      barFill.style.width = "0%";
      contractLink.removeAttribute("href");
      for (const step of stepsList.children) step.className = "step";
      claimButton.hidden = true;
      disputeControls.hidden = true;
      disputesCard.hidden = true;
      sponsorCard.hidden = true;
      operatorCard.hidden = true;
      mineBody.replaceChildren(...(state.loadError ? [] : [el("div", {className:"skeleton waiting-line", ariaLabel:"Reading reward"})]));
      if (state.loadError) {
        bigNumber.className = "big";
        for (const node of [bigNumber, disputeValue, deadlineValue, operatorValue]) node.textContent = "Unavailable";
      }
      if (earlyCampaign && !state.loadError) {
        statusPill.textContent = statusOf(earlyCampaign, now).label;
        deadlineValue.textContent = formatDateTime(earlyCampaign.claimDeadline);
        disputeValue.textContent = earlyCampaign.disputeEnd ? formatDateTime(earlyCampaign.disputeEnd) : "Not started";
      }
      renderPrimary();
      return;
    }

    const campaign = overview.campaign;
    lead.textContent =
      overview.rewards.length > 0
        ? `${amountText(overview.total ?? campaign.balance, campaign.rewardUnit)} shared by ${overview.rewards.length} liquidity providers. Anyone can check the split before claiming.`
        : defaultLead;
    const chosen = overview.campaigns?.find((choice) => choice.id === campaign.id);
    title.textContent = chosen ? campaignName(chosen.label) : "Reward campaign";
    const claimedSum = overview.rewards.filter((r) => r.claimed).reduce((sum, r) => sum + r.amount, 0n);
    const totalSum = overview.rewards.reduce((sum, r) => sum + r.amount, 0n);
    const pending = overview.rewards.length > 0 && campaign.phase === "proposed" ? totalSum - claimedSum : campaign.balance;
    const status = statusOf({ ...campaign, balance: pending }, now);
    statusPill.className = `pill ${status.tone}`;
    const selectedChoice = overview.campaigns?.find((choice) => choice.id === campaign.id);
    const selectedOption = campaignSelect.selectedOptions[0];
    if (selectedChoice && selectedOption) {
      const suffix = selectedOption.textContent?.endsWith(` · ${campaign.id.slice(0, 6)}`) ? ` · ${campaign.id.slice(0, 6)}` : "";
      const text = campaignOptionText(selectedChoice.label, status.label) + suffix;
      if (selectedOption.textContent !== text) selectedOption.textContent = text;
    }
    statusPill.textContent = status.label;

    const budget = overview.total ?? campaign.balance;
    const isAda = campaign.rewardUnit === "lovelace";
    bigNumber.className = "big";
    bigNumber.replaceChildren(isAda ? formatAda(pending) : pending.toString(), el("small", { textContent: isAda ? "ADA" : campaign.rewardUnit.slice(-8) }));
    subLine.textContent = `of ${amountText(budget, campaign.rewardUnit)} in rewards`;
    const ratio = totalSum === 0n ? 0 : Number((claimedSum * 1000n) / totalSum) / 10;
    barFill.style.width = `${ratio}%`;
    const claimedCount = overview.rewards.filter((r) => r.claimed).length;
    const refundable = now > campaign.claimDeadline ? campaign.balance : 0n;
    const tile = (name: string, amount: bigint) =>
      el("div", { className: "budget-tile" }, [el("dt", { className: "label", textContent: name }), el("dd", { textContent: amountText(amount, campaign.rewardUnit) })]);
    budgetLegend.replaceChildren(tile("Claimed", claimedSum), tile("Unclaimed", refundable ? 0n : pending), tile("Refundable", refundable));
    bar.dataset.refundable = String(refundable > 0n);
    progressLine.textContent = overview.rewards.length ? `${claimedCount} of ${overview.rewards.length} holders claimed` : "No split published yet";
    if (overview.sharded) {
      shardLine.hidden = false;
      shardLine.textContent = `${overview.sharded.activeShards} of ${overview.sharded.shardCount} shards still hold rewards. Up to ${overview.sharded.shardCount} claims fit in one block.`;
    } else {
      shardLine.hidden = true;
      shardLine.textContent = "";
    }

    if (campaign.disputeEnd === null) {
      disputeValue.textContent = "Not started";
      disputeNote.textContent = "Starts when the split is published";
    } else if (campaign.disputeEnd > now) {
      disputeValue.textContent = formatCountdown(campaign.disputeEnd - now);
      disputeNote.textContent = `Ends ${formatDateTime(campaign.disputeEnd)}. The sponsor can veto until then.`;
    } else {
      disputeValue.textContent = "Ended";
      disputeNote.textContent = formatDateTime(campaign.disputeEnd);
    }
    const operator = overview.operator;
    if (operator.kind === "key") {
      operatorValue.textContent = "One key";
      operatorNote.replaceChildren("Key ", hashChip(operator.hash, { what: "operator key hash" }));
      operatorSigners.replaceChildren();
    } else if (operator.threshold !== null && operator.signers !== null) {
      operatorValue.textContent = `${operator.threshold} of ${operator.signers} quorum`;
      operatorNote.replaceChildren(`${operator.threshold} of ${operator.signers} needed · `, hashChip(operator.hash, { what: "quorum script hash" }));
      const approved = new Set(operator.approvedBy ?? []);
      operatorSigners.replaceChildren(
        ...(operator.quorumSigners ?? []).map((hash, i) => {
          const signed = approved.has(hash);
          const suffix = approved.size === 0 ? "" : signed ? " ✓" : "";
          return el("span", {
            className: `signer-chip mono${signed ? " signed" : ""}`,
            title: signed ? `Signer ${i + 1} approved the latest root (${hash})` : `Signer ${i + 1} (${hash})`,
            textContent: `S${i + 1} ${shorten(hash, 6, 4)}${suffix}`,
          });
        }),
      );
      if (operator.publishTx) operatorSigners.append(link("Publish transaction", explorerTxUrl(operator.publishTx)));
      if (!operator.approvedBy && campaign.root) operatorSigners.append("Signers not available");
    } else {
      operatorValue.textContent = "Script quorum";
      operatorNote.replaceChildren("Script ", hashChip(operator.hash, { what: "operator script hash" }));
      operatorSigners.replaceChildren();
    }
    if (campaign.claimDeadline > now) {
      deadlineValue.textContent = formatCountdown(campaign.claimDeadline - now);
      deadlineNote.textContent = `Ends ${formatDateTime(campaign.claimDeadline)}`;
    } else {
      deadlineValue.textContent = "Passed";
      deadlineNote.textContent = formatDateTime(campaign.claimDeadline);
    }

    phaseProgress.value = status.step;
    [...stepsList.children].forEach((item, index) => {
      if (index === status.step) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current");
      item.className = `step${index < status.step ? " done" : index === status.step ? " current" : ""}`;
    });

    const sharded = overview.sharded;
    const openDisputes = sharded?.disputes ?? [];
    const hasOpenDispute = openDisputes.length > 0;
    const myKey = state.address ? paymentKeyHash(state.address) : null;
    const myKeys = state.address ? addressKeys(state.address) : null;
    const mine = myKeys === null ? undefined : overview.rewards.find((row) => row.pkh === myKeys.pkh && row.skh === myKeys.skh);
    if (state.address === null) {
      claimButton.hidden = true;
      claimHint.textContent = "";
      disputeControls.hidden = true;
      mineBody.replaceChildren(el("p", { className: "hint", textContent: "Connect your wallet to see and claim your share." }));
    } else if (!mine) {
      claimButton.hidden = true;
      claimHint.textContent = "";
      disputeControls.hidden = true;
      mineBody.replaceChildren(el("p", { className: "hint", textContent: "This wallet has no reward in this campaign." }));
    } else {
      mineBody.replaceChildren(
        el("div", { className: "amount", textContent: amountText(mine.amount, campaign.rewardUnit) }),
        el("div", { className: "label", textContent: `Your share: ${formatShare(mine.amount, totalSum)} of the pool`, title: `Leaf ${mine.index} in the published proof` }),
      );
      claimButton.hidden = false;
      const claimBlockReason = mine.claimed
        ? "Already claimed."
        : hasOpenDispute
          ? "Claims are paused while a holder dispute is open."
          : undefined;
      applyAvailability(claimButton, claimHint, canClaim(campaign, now), claimBlockReason);

      const canShowDispute = Boolean(sharded && client.openDispute && campaign.phase === "proposed" && campaign.disputeEnd !== null && now <= campaign.disputeEnd);
      disputeControls.hidden = !canShowDispute;
      if (canShowDispute && sharded) {
        const alreadyDisputed = openDisputes.some((d) => d.holderPkh === mine.pkh && d.holderSkh === mine.skh);
        const atCap = openDisputes.length >= sharded.maxDisputes;
        disputeButton.textContent = `Dispute the split (${formatAda(sharded.disputeBond)} ADA bond)`;
        disputeButton.disabled = busy || alreadyDisputed || atCap;
        disputeReasonInput.disabled = busy || alreadyDisputed || atCap;
        disputeHint.textContent = alreadyDisputed
          ? "You already have an open dispute on this root."
          : atCap
            ? `Maximum of ${sharded.maxDisputes} open disputes reached.`
            : `Locks ${formatAda(sharded.disputeBond)} ADA. Returned if upheld; added to campaign budget if rejected.`;
      }
    }

    const canResolve = Boolean(sharded && client.resolveDispute && isOperator(operator, myKey));
    const inDisputeWindow = campaign.phase === "proposed" && campaign.disputeEnd !== null && now <= campaign.disputeEnd;
    disputesCard.hidden = !sharded || (!hasOpenDispute && !inDisputeWindow);
    if (sharded && !disputesCard.hidden) {
      disputeSummary.textContent = hasOpenDispute
        ? `${openDisputes.length} of ${sharded.maxDisputes} open ${openDisputes.length === 1 ? "dispute" : "disputes"} · claims paused until quorum resolves.`
        : `No open disputes · eligible holders can lock ${formatAda(sharded.disputeBond)} ADA during the dispute window (max ${sharded.maxDisputes}).`;
      disputeList.replaceChildren(
        ...openDisputes.map((d, idx) => {
          const item = el("li", { className: "dispute-item" }, [
            el("div", { className: "dispute-meta" }, [
              el("strong", { textContent: `Dispute #${idx + 1} · ${formatAda(d.bond)} ADA bond` }),
              el("span", { className: "label mono", textContent: `Holder ${shorten(d.holderPkh, 8, 6)}` }),
            ]),
            el("div", { className: "kv" }, [
              el("span", { className: "label", textContent: "Reason hash" }),
              hashChip(d.reasonHash, { what: "dispute reason hash" }),
            ]),
          ]);
          if (canResolve) {
            const upholdBtn = el("button", { className: "btn small", textContent: "Uphold (replace root)", disabled: busy });
            const rejectBtn = el("button", { className: "btn secondary small", textContent: "Reject (keep bond)", disabled: busy });
            upholdBtn.addEventListener(
              "click",
              txAction("resolve-dispute", disputeResult, "Dispute upheld; bond returned and root replaced.", () =>
                client.resolveDispute!(idx, true, [...selectedCosigners]),
              ),
            );
            rejectBtn.addEventListener(
              "click",
              txAction("resolve-dispute", disputeResult, "Dispute rejected; bond added to budget.", () =>
                client.resolveDispute!(idx, false, [...selectedCosigners]),
              ),
            );
            item.append(el("div", { className: "actions left" }, [upholdBtn, rejectBtn]));
          }
          return item;
        }),
      );
    }

    sponsorCard.hidden = !isSponsor(campaign, myKey);
    applyAvailability(vetoButton, vetoHint, canVeto(campaign, now));
    applyAvailability(refundButton, refundHint, canRefund(campaign, now));

    const showOperator = Boolean(client.publishRoot) && isOperator(operator, myKey);
    operatorCard.hidden = !showOperator;
    if (showOperator) {
      const needsCosigners = operator.kind === "script" && (operator.threshold ?? 1) > 1;
      cosignerWrap.hidden = !needsCosigners;
      if (needsCosigners && state.walletId && cosignersForWallet !== state.walletId) {
        void refreshCosigners(state.walletId);
      }
      applyAvailability(publishButton, publishHint, canPublish(campaign, now));
    }
    renderPrimary();
  }

  /** The one action that fits this wallet and phase, mirroring the stages of the button it stands for. */
  function renderPrimary(): void {
    const show = (label: string, target: HTMLButtonElement | null, onClick: () => void, disabled = false): void => {
      primaryOnClick = onClick;
      primaryTarget = target;
      primaryButton.dataset.action = label;
      const stage = target?.dataset.stage;
      const status = target?.querySelector(".action-label")?.textContent ?? "";
      const detail = stage && stage !== "ready" && status.includes(" · ") ? status.slice(status.indexOf(" · ")) : "";
      const text = `${label}${detail}`;
      if (primaryButton.textContent !== text) primaryButton.textContent = text;
      primaryButton.disabled = target ? target.disabled : disabled;
      primaryButton.setAttribute("aria-busy", target?.getAttribute("aria-busy") ?? "false");
    };
    const overview = state.overview;
    if (state.address === null) {
      show("Connect wallet", null, () => connectButton.click(), connectButton.disabled);
      return;
    }
    if (!overview) {
      if (state.loadError) show("Try again", null, () => void loadOverview(), false);
      else show("Loading campaign…", null, () => undefined, true);
      return;
    }
    if (!claimButton.hidden && (!claimButton.disabled || claimAction.isBusy())) {
      show("Claim my reward", claimButton, () => claimButton.click());
      return;
    }
    if (!disputeControls.hidden && !disputeButton.disabled) {
      show("Dispute the split", null, () => {
        disputeControls.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        disputeReasonInput.focus();
      });
      return;
    }
    if (!sponsorCard.hidden && !refundButton.disabled) {
      show("Refund the remaining budget", refundButton, () => refundButton.click());
      return;
    }
    if (!operatorCard.hidden && (!publishButton.disabled || publishAction.isBusy())) {
      show("Publish the split", publishButton, () => publishButton.click());
      return;
    }
    show("Check the split", verifyButton, () => verifyHero.click(), verifyHero.disabled && !verifyAction.isBusy());
  }

  render();
  if (options.walletId) connect(options.walletId);
  else void loadOverview().then(restoreWallet);
  const page = app.ownerDocument;
  let missed = false;
  function poll(): void {
    if (page.hidden) {
      missed = true;
      return;
    }
    void loadOverview();
  }
  function resume(): void {
    if (page.hidden || !missed) return;
    missed = false;
    void loadOverview();
  }
  page.addEventListener("visibilitychange", resume);
  const timers = [setInterval(renderLive, 1000), setInterval(poll, 30_000)];
  return {
    refresh: () => void loadOverview(),
    stop: () => {
      timers.forEach((timer) => clearInterval(timer));
      page.removeEventListener("visibilitychange", resume);
      window.removeEventListener("hashchange", onHash);
    },
  };
}
