import "./landing.css";

import { explorerTxUrl } from "./client.js";
import type { EvidenceKind, EvidenceTx, PreprodDeployment } from "./deployment.js";
import { el } from "./dom.js";
import { hashChip } from "./hash-chip.js";

export const LANDING_HEADLINE = "Fair LP rewards, paid on-chain.";
export const LANDING_LEAD =
  "Sponsors fund a campaign, anyone can check the split, holders claim their share. No trust in the operator required.";

export type LandingOptions = {
  loadDeployment: () => Promise<PreprodDeployment>;
  testCount: number;
};

const SVG = "http://www.w3.org/2000/svg";

function icon(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "landing-icon");
  for (const d of paths) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const ICONS = {
  fund: ["M4 8h16v11H4z", "M8 8V6a4 4 0 0 1 8 0v2", "M12 12v3"],
  verify: ["M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z", "M15.5 15.5 20 20", "M7.5 10.5l2 2 3.5-3.5"],
  claim: ["M12 4v10", "M8 10l4 4 4-4", "M5 17v3h14v-3"],
};

const STEPS: { icon: keyof typeof ICONS; title: string; body: string }[] = [
  {
    icon: "fund",
    title: "Sponsor funds the campaign",
    body: "The sponsor locks an ADA budget in a contract with a deadline. From then on, only the contract's rules can move it.",
  },
  {
    icon: "verify",
    title: "Anyone verifies or disputes the split",
    body: "The operator publishes who gets what. Anyone can recompute it from public LP history, and a holder who finds a mistake can dispute it.",
  },
  {
    icon: "claim",
    title: "Holders claim their reward",
    body: "Each holder claims their own share with a proof. Nobody has to pay them out by hand.",
  },
];

const RULES: { title: string; body: string }[] = [
  {
    title: "Every claim is checked against a public proof",
    body: "The contract pays a claim only if it matches the published split. A wrong amount or a second claim is refused.",
  },
  {
    title: "A dispute pauses claims, it never freezes funds",
    body: "While a dispute is open, nobody can claim. After the deadline, every unclaimed ADA returns to the sponsor.",
  },
  {
    title: "Disputes need a bond, so false ones cost money",
    body: "Opening a dispute locks a bond. If the dispute is right, the holder gets it back. If not, it stays in the campaign.",
  },
];

const PROOF_ORDER: EvidenceKind[] = ["create", "publish", "claim", "dispute", "refund"];

function liveCampaignId(deployment: PreprodDeployment): string {
  return deployment.evidence?.find((tx) => tx.kind === "create")?.campaignId ?? deployment.campaignId;
}

export function liveCampaignHref(campaignId: string | null): string {
  return campaignId ? `./?${new URLSearchParams({ campaign: campaignId }).toString()}` : "./?mode=campaign";
}

export const SIMULATION_HREF = "./?mode=scenarios";

function proofRow(tx: EvidenceTx): HTMLElement {
  return el("li", { className: "proof-row" }, [
    el("span", { className: "proof-label", textContent: tx.label }),
    hashChip(tx.txHash, { href: explorerTxUrl(tx.txHash), what: "transaction hash" }),
  ]);
}

function figure(value: string, label: string, title?: string): HTMLElement {
  const node = el("div", { className: "figure" }, [
    el("dt", { className: "figure-label", textContent: label }),
    el("dd", { className: "figure-value num-text", textContent: value }),
  ]);
  if (title) node.title = title;
  return node;
}

export function mountLanding(app: HTMLElement, options: LandingOptions): void {
  document.body.classList.add("landing-mode");

  const openLive = el("a", { className: "btn landing-primary", href: liveCampaignHref(null), textContent: "Open live campaign" });
  const trySim = el("a", { className: "btn landing-sim", href: SIMULATION_HREF }, [
    el("span", { className: "sim-tag", textContent: "Simulation" }),
    "Try simulation, no wallet",
  ]);
  const topOpen = el("a", { className: "btn secondary small", href: liveCampaignHref(null), textContent: "Open the app" });

  const proofList = el("ol", { className: "proof-list" });
  const proofStatus = el("p", { className: "hint", role: "status", textContent: "Loading the transactions from deployments/preprod.json…" });
  const figures = el("dl", { className: "figures" });

  const steps = el(
    "ol",
    { className: "how-steps" },
    STEPS.map((step, i) =>
      el("li", { className: "how-step" }, [
        el("div", { className: "how-step-head" }, [icon(ICONS[step.icon]), el("span", { className: "how-step-number", textContent: String(i + 1) })]),
        el("h3", { textContent: step.title }),
        el("p", { textContent: step.body }),
      ]),
    ),
  );

  const rules = el(
    "div",
    { className: "rule-cards" },
    RULES.map((rule) => el("article", { className: "rule-card" }, [el("h3", { textContent: rule.title }), el("p", { textContent: rule.body })])),
  );

  app.replaceChildren(
    el("header", { className: "topbar" }, [
      el("div", { className: "brand" }, [el("div", { className: "brand-mark" }, [el("span"), el("span"), el("span")]), "reward-proof"]),
      el("span", { className: "pill plain", textContent: "Cardano preprod" }),
      el("div", { className: "spacer" }),
      topOpen,
    ]),
    el("main", { className: "page landing" }, [
      el("section", { className: "landing-hero", ariaLabelledby: "landing-title" } as Partial<HTMLElement>, [
        el("h1", { id: "landing-title" }, ["Fair LP rewards, paid ", el("span", { className: "nowrap", textContent: "on-chain." })]),
        el("p", { className: "landing-lead", textContent: LANDING_LEAD }),
        el("div", { className: "landing-ctas" }, [openLive, trySim]),
        el("p", { className: "landing-note", textContent: "The live campaign runs on Cardano preprod, the public test network. The simulation runs in your browser and never touches the chain." }),
      ]),
      el("section", { className: "landing-section", ariaLabel: "How it works" } as Partial<HTMLElement>, [el("h2", { textContent: "How it works" }), steps]),
      el("section", { className: "landing-section", ariaLabel: "Rules enforced on-chain" } as Partial<HTMLElement>, [
        el("h2", { textContent: "Rules enforced on-chain, not promised" }),
        rules,
      ]),
      el("section", { className: "landing-section proof", ariaLabel: "Running on Cardano preprod" } as Partial<HTMLElement>, [
        el("h2", { textContent: "Running on Cardano preprod" }),
        el("p", { className: "landing-sub", textContent: "Each step above has a real transaction. Open any of them in the explorer." }),
        proofStatus,
        proofList,
        figures,
      ]),
    ]),
    el("footer", { className: "landing-footer" }, [
      "Preprod is a test network: its ADA has no value. ",
      el("a", { href: "https://github.com/rodrigo-p-retacchi/reward-proof", target: "_blank", rel: "noopener noreferrer", textContent: "Source code" }),
    ]),
  );

  const renderFigures = (deployment: PreprodDeployment | null): void => {
    const live = deployment ? (deployment.campaigns ?? []).find((c) => c.campaignId === liveCampaignId(deployment)) : undefined;
    const shards = deployment?.evidence?.find((tx) => tx.kind === "create")?.shards;
    const quorum = live?.quorum ?? deployment?.quorum;
    const timed = live?.attribution.attributionVersion === 2;
    figures.replaceChildren(
      ...[
        shards ? figure(String(shards), "parallel claims per block", `The live campaign splits its budget into ${shards} shards, so ${shards} holders can claim in the same block.`) : null,
        quorum ? figure(`${quorum.threshold} of ${quorum.signers.length}`, "signers to publish a split", "The operator is a quorum: no single key can publish or change the split.") : null,
        timed ? figure("By time", "rewards weighted by how long LP was held", "Attribution version 2: LP held for longer earns more.") : null,
        figure(String(options.testCount), "automated tests", "Test cases in the on-chain, off-chain and app suites, counted when this page was built. CI runs them on every push."),
      ].filter((node): node is HTMLElement => node !== null),
    );
  };
  renderFigures(null);

  void options
    .loadDeployment()
    .then((deployment) => {
      const href = liveCampaignHref(liveCampaignId(deployment));
      openLive.href = href;
      topOpen.href = href;
      const proofs = [...(deployment.evidence ?? [])].sort((a, b) => PROOF_ORDER.indexOf(a.kind) - PROOF_ORDER.indexOf(b.kind));
      proofList.replaceChildren(...proofs.map(proofRow));
      proofStatus.hidden = proofs.length > 0;
      if (proofs.length === 0) proofStatus.textContent = "No transactions are recorded in deployments/preprod.json yet.";
      renderFigures(deployment);
    })
    .catch(() => {
      proofStatus.textContent = "Could not load deployments/preprod.json. The live campaign still opens from the button above.";
    });
}
