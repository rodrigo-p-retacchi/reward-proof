import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { canClaim, canRefund, canVeto } from "./rules.js";
import {
  BAD_TEXT,
  buildWorld,
  button,
  PHASES,
  ROLES,
  settle,
  SHAPES,
  TIMES,
  visible,
  type PhaseName,
  type Role,
  type World,
} from "./testkit.js";

vi.mock("./wallet.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wallet.js")>();
  return { ...original, listWallets: async () => [{ id: "mock", name: "Mock", icon: "" }] };
});

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  URL.createObjectURL = () => "blob:mock";
  URL.revokeObjectURL = () => undefined;
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.open = false;
  };
});

type Scenario = { name: string; phase: PhaseName; role: Role; shapeIndex: number; time: number };

const scenarios: Scenario[] = [];
let spin = 0;
for (const phase of PHASES) {
  for (const role of ROLES) {
    for (const time of TIMES) {
      const shapeIndex = spin++ % SHAPES.length;
      const shape = SHAPES[shapeIndex]!;
      scenarios.push({
        name: `${phase} / ${role} / t=${time} / ${shape.rows} rows, ${shape.unit === "lovelace" ? "ADA" : "token"}, vetoes ${shape.vetoes}${shape.settled ? ", settled" : ""}`,
        phase,
        role,
        shapeIndex,
        time,
      });
    }
  }
}

let world: World | null = null;
afterEach(() => {
  world?.stop();
  world = null;
  localStorage.clear();
  document.body.replaceChildren();
});

async function open(scenario: Scenario): Promise<World> {
  const built = buildWorld(scenario.phase, scenario.role, SHAPES[scenario.shapeIndex]!, scenario.time);
  world = built;
  built.mount(scenario.role === "disconnected" ? undefined : "mock");
  await settle();
  return built;
}

describe("dashboard matrix: what the screen shows", () => {
  it.each(scenarios)("renders with no broken text: $name", async (scenario) => {
    const { host } = await open(scenario);
    expect(host.textContent).not.toMatch(BAD_TEXT);
    expect(host.querySelector(".pill")?.textContent?.length).toBeGreaterThan(0);
  });

  it.each(scenarios)("offers exactly the actions the rules allow: $name", async (scenario) => {
    const { host, probe, rows, address } = await open(scenario);
    const campaign = probe.campaign();
    const now = scenario.time;
    expect(host.textContent).toContain("Updated 0 s ago");
    expect(host.textContent).toContain("Refundable");
    expect(host.querySelectorAll(".steps [aria-current=step]")).toHaveLength(1);
    const claim = button(host, "Claim reward");
    const veto = button(host, "Veto the split");
    const refund = button(host, "Refund the remaining budget");
    const row = address === null ? undefined : rows.find((item) => item.address === address);
    const hasReward = row !== undefined;
    const sponsor = scenario.role === "sponsor-holder" || scenario.role === "sponsor-only";

    if (!hasReward) {
      expect(claim === undefined || !visible(claim)).toBe(true);
    } else {
      expect(claim !== undefined && visible(claim)).toBe(true);
      const expected = canClaim(campaign, now).allowed && !row.claimed;
      expect(claim!.disabled).toBe(!expected);
    }
    const tagged = [...host.querySelectorAll(".you")].length;
    expect(tagged).toBe(hasReward ? rows.filter((item) => item.address === address).length : 0);
    expect(visible(veto!)).toBe(sponsor);
    expect(visible(refund!)).toBe(sponsor);
    if (sponsor) {
      expect(veto!.disabled).toBe(!canVeto(campaign, now).allowed);
      expect(refund!.disabled).toBe(!canRefund(campaign, now).allowed);
    }
  });

  it.each(scenarios)("survives hammering every button 25 times: $name", async (scenario) => {
    const { host, probe, initialBudget } = await open(scenario);
    const labels = ["Claim reward", "Veto the split", "Refund the remaining budget", "Recompute the root", "Check the split", "Download evidence"];
    for (const label of labels) {
      const target = button(host, label);
      if (!target || !visible(target) || target.disabled) continue;
      for (let i = 0; i < 25; i++) target.click();
      await settle();
    }
    expect(probe.peak.claim ?? 0).toBeLessThanOrEqual(1);
    expect(probe.peak.veto ?? 0).toBeLessThanOrEqual(1);
    expect(probe.peak.refund ?? 0).toBeLessThanOrEqual(1);
    expect(probe.calls.claim ?? 0).toBeLessThanOrEqual(1);
    expect(probe.calls.veto ?? 0).toBeLessThanOrEqual(1);
    expect(probe.calls.refund ?? 0).toBeLessThanOrEqual(1);
    const live = await probe.client.getCampaign();
    expect(live.balance >= 0n).toBe(true);
    expect(live.balance <= initialBudget).toBe(true);
    expect(live.vetoes).toBeLessThanOrEqual(live.maxVetoes);
    expect(host.textContent).not.toMatch(BAD_TEXT);
  });
});
