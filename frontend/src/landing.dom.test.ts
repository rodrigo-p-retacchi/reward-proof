import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { parseDeployment, type PreprodDeployment } from "./deployment.js";
import { LANDING_HEADLINE, mountLanding, SIMULATION_HREF } from "./landing.js";
import { opensApp } from "./nav.js";

const DEPLOYMENT_FILE = resolve(process.cwd(), "../deployments/preprod.json");
const real = parseDeployment(JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8")));

async function mount(load: () => Promise<PreprodDeployment> = async () => real) {
  const app = document.createElement("div");
  document.body.replaceChildren(app);
  mountLanding(app, { loadDeployment: load, testCount: 1234 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return app;
}

function linkByText(app: HTMLElement, text: string): HTMLAnchorElement {
  const link = [...app.querySelectorAll("a")].find((a) => a.textContent?.includes(text));
  if (!link) throw new Error(`no link with ${text}`);
  return link;
}

describe("overview page", () => {
  it("says what the project does in one headline and one sentence", async () => {
    const app = await mount();
    expect(app.querySelector("h1")!.textContent).toBe(LANDING_HEADLINE);
    expect(app.querySelector(".landing-lead")!.textContent).toMatch(/^Sponsors fund a campaign/);
    expect([...app.querySelectorAll(".how-step h3")].map((h) => h.textContent)).toEqual([
      "Sponsor funds the campaign",
      "Anyone verifies or disputes the split",
      "Holders claim their reward",
    ]);
    expect(app.querySelectorAll(".rule-card")).toHaveLength(3);
  });

  it("routes the primary button to the live campaign and the secondary one to the simulation", async () => {
    const app = await mount();
    const live = linkByText(app, "Open live campaign");
    const create = real.evidence!.find((tx) => tx.kind === "create")!;
    expect(live.getAttribute("href")).toBe(`./?campaign=${create.campaignId}`);
    expect(opensApp(live.getAttribute("href")!.slice(2))).toBe(true);

    const sim = linkByText(app, "Try simulation, no wallet");
    expect(sim.getAttribute("href")).toBe(SIMULATION_HREF);
    expect(sim.classList.contains("landing-sim")).toBe(true);
    expect(sim.querySelector(".sim-tag")!.textContent).toBe("Simulation");
    expect(live.className).not.toBe(sim.className);
  });

  it("links every proof transaction from deployments/preprod.json, short with the full hash in a tooltip", async () => {
    const app = await mount();
    const chips = [...app.querySelectorAll<HTMLElement>(".proof-row .hash-chip")];
    expect(chips.map((chip) => chip.dataset.hash)).toEqual(
      ["create", "publish", "claim", "dispute", "refund"].map((kind) => real.evidence!.find((tx) => tx.kind === kind)!.txHash),
    );
    for (const chip of chips) {
      const link = chip.querySelector("a")!;
      expect(link.href).toBe(`https://preprod.cardanoscan.io/transaction/${chip.dataset.hash}`);
      expect(link.title).toBe(chip.dataset.hash);
      expect(link.textContent!.length).toBeLessThan(16);
    }
  });

  it("shows the proof from whatever the deployment file says, not from fixed strings", async () => {
    const hash = "ab".repeat(32);
    const app = await mount(async () => ({
      ...real,
      evidence: [{ kind: "claim", label: "A claim", campaignId: "cd".repeat(32), txHash: hash }],
    }));
    expect([...app.querySelectorAll<HTMLElement>(".proof-row .hash-chip")].map((c) => c.dataset.hash)).toEqual([hash]);
    expect(linkByText(app, "Open live campaign").getAttribute("href")).toBe(`./?campaign=${real.campaignId}`);
  });

  it("shows the key numbers from the deployment and the build-time test count", async () => {
    const app = await mount();
    const figures = [...app.querySelectorAll(".figure")].map((f) => f.textContent);
    expect(figures).toContain("parallel claims per block16");
    expect(figures).toContain("signers to publish a split2 of 3");
    expect(figures.some((f) => f!.startsWith("rewards weighted"))).toBe(true);
    expect(figures).toContain("automated tests1234");
  });

  it("explains a missing deployment file and keeps the buttons working", async () => {
    const app = await mount(async () => {
      throw new Error("offline");
    });
    expect(app.querySelector("[role=status]")!.textContent).toContain("Could not load deployments/preprod.json");
    expect(linkByText(app, "Open live campaign").getAttribute("href")).toBe("./?mode=campaign");
  });
});

describe("the evidence record", () => {
  it("parses the five proof transactions", () => {
    expect(real.evidence!.map((tx) => tx.kind)).toEqual(["create", "publish", "claim", "dispute", "refund"]);
  });

  it("rejects a malformed transaction hash", () => {
    const raw = JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8"));
    raw.evidence[0].txHash = "not-a-hash";
    expect(() => parseDeployment(raw)).toThrow(/evidence\[0\]\.txHash/);
  });
});
