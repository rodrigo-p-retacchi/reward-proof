import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { LAB_BANNER, mountScenarios } from "./scenarios.js";

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.body.className = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
});

function open(hash = "#preset=late&step=0"): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  history.replaceState(null, "", `/?mode=scenarios${hash}`);
  mountScenarios(host);
  return host;
}

const visibleText = (node: Element) => node.textContent ?? "";

describe("scenario lab layout", () => {
  it("says it is a simulation at the top and uses the lab accent", () => {
    const host = open();
    const banner = host.querySelector(".lab-banner")!;
    expect(host.querySelector("main")!.firstElementChild).toBe(banner);
    expect(banner.textContent).toContain(LAB_BANNER);
    expect(document.body.classList.contains("lab-mode")).toBe(true);
  });

  it("keeps the banner when switching presets and campaigns", () => {
    const host = open();
    host.querySelector<HTMLButtonElement>('[data-preset="double"]')!.click();
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "New campaign")!.click();
    expect(host.querySelector(".lab-banner")!.textContent).toContain(LAB_BANNER);
  });

  it("has three areas: presets, story and result", () => {
    const host = open();
    const areas = [...host.querySelector(".lab-grid")!.children].map((node) => node.className);
    expect(areas).toEqual(["lab-presets", "lab-story", "lab-result"]);
  });

  it("names presets for humans and marks the selected one", () => {
    const host = open();
    const pressed = () => [...host.querySelectorAll<HTMLButtonElement>(".preset[aria-pressed=true]")].map((b) => b.dataset.preset);
    expect(pressed()).toEqual(["late"]);
    expect(host.querySelector('[data-preset="late"] .preset-title')!.textContent).toBe("Early vs late minter");
    host.querySelector<HTMLButtonElement>('[data-preset="quorum"]')!.click();
    expect(pressed()).toEqual(["quorum"]);
  });

  it("labels the simulated campaign and makes New campaign secondary", () => {
    const host = open();
    expect(host.querySelector(".lab-bar .label")!.textContent).toBe("Simulated campaign");
    expect(host.querySelector<HTMLSelectElement>(".lab-bar select")!.selectedOptions[0]!.textContent).toBe("Simulated campaign 1 · Early vs late minter");
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "New campaign")!;
    expect(button.classList.contains("secondary")).toBe(true);
  });
});

describe("scenario lab units", () => {
  it("uses ADA, holder names and days; lovelace and slots only in tooltips", () => {
    const host = open();
    const story = host.querySelector(".lab-story")!;
    const result = host.querySelector(".lab-result")!;
    expect(visibleText(result)).toContain("ADA");
    expect(visibleText(result)).toContain("Alice");
    expect(visibleText(result)).toContain("Bob");
    expect(visibleText(story)).toContain("On day 100 of 100, Bob mints 100 LP.");
    for (const node of [story, result]) {
      expect(visibleText(node)).not.toMatch(/lovelace/i);
      expect(visibleText(node)).not.toMatch(/\bslot/i);
    }
    expect(host.querySelector<HTMLInputElement>(".builder-terms input")!.title).toBe("20,000,000 lovelace");
    expect(host.querySelector<HTMLOutputElement>(".day-out")!.title).toBe("slot 0");
  });

  it("explains each holder's amount in one line", () => {
    const host = open();
    const rows = [...host.querySelectorAll(".result-row")];
    expect(rows[1]!.querySelector(".why-v2")!.textContent).toBe(
      "v2: Minted 100 LP on day 100, held 1 of 100 days → 1% of LP-time → 0.20 ADA",
    );
    expect(rows[1]!.querySelector(".why-v1")!.textContent).toBe("v1: Net 100 LP of 200 → 50% of net LP → 10.00 ADA");
  });

  it("shows roots in short form and says why they differ", () => {
    const host = open();
    const result = host.querySelector(".lab-result")!;
    expect(visibleText(result)).not.toMatch(/[0-9a-f]{64}/);
    expect(result.querySelectorAll(".scenario-comparison .hash-chip")).toHaveLength(2);
    expect(result.querySelector(".root-note")!.textContent).toBe("Roots differ because v2 weights time.");
  });
});

describe("scenario lab step through", () => {
  it("lists exactly as many steps as the counter", () => {
    for (const preset of ["late", "transfer", "double", "veto", "quorum", "refund"]) {
      const host = open(`#preset=${preset}&step=0`);
      const total = Number(/\/ (\d+)/.exec(host.querySelector(".step-counter")!.textContent!)![1]);
      expect(host.querySelectorAll(".step-list li")).toHaveLength(total);
      expect(host.querySelector(".story-count")!.textContent).toContain(`${total} steps`);
      document.body.innerHTML = "";
    }
  });

  it("updates in place, highlights for one second and never replaces blocks above", () => {
    vi.useFakeTimers();
    const host = open("#preset=double&step=0");
    const head = host.querySelector(".story-head");
    const card = host.querySelector(".step-card")!;
    const next = [...host.querySelectorAll<HTMLButtonElement>(".step-controls button")].find((b) => b.textContent === "Next")!;
    next.click();
    expect(host.querySelector(".story-head")).toBe(head);
    expect(host.querySelector(".step-card")).toBe(card);
    expect(card.classList.contains("flash")).toBe(true);
    expect(host.querySelector(".step-list li.current")!.textContent).toContain("Alice claims 10.00 ADA.");
    expect(host.querySelector(".result-balance strong")!.classList.contains("flash")).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(card.classList.contains("flash")).toBe(false);
  });

  it("shows only changed values, the claim dots and the exact contract rule", () => {
    const host = open("#preset=double&step=1");
    const card = host.querySelector(".step-card")!;
    expect(card.querySelector(".step-sentence")!.textContent).toBe("Alice claims 10.00 ADA.");
    expect([...card.querySelectorAll(".step-change")].map((n) => n.textContent)).toEqual(["Campaign balance50.00 ADA → 40.00 ADA"]);
    expect(card.querySelectorAll(".claim-dot")).toHaveLength(5);
    expect(card.querySelectorAll(".claim-dot.filled")).toHaveLength(1);
    expect(card.querySelector(".step-rule")!.textContent).toContain("✓ Each holder can claim once");
    expect(card.querySelector(".step-exact-rule")!.textContent).toContain("campaign.ak Claim: bitmap.set(claimed, index) needs the bit unset");
    expect(card.querySelector(".claim-dots-row .label")!.textContent).toBe("Claimed: 1 of 5 holders");

    const next = [...host.querySelectorAll<HTMLButtonElement>(".step-controls button")].find((b) => b.textContent === "Next")!;
    next.click();
    expect(card.querySelector(".step-rule")!.className).toContain("bad");
    expect(card.querySelector(".step-rule")!.textContent).toContain("✗ Each holder can claim once");
    expect(card.querySelector(".step-remedy")!.textContent).toContain("Choose an unclaimed leaf");
    expect(card.querySelector(".step-change.none")).not.toBeNull();
  });

  it("jumps to a step from the list", () => {
    const host = open("#preset=veto&step=0");
    host.querySelectorAll<HTMLButtonElement>(".step-row")[5]!.click();
    expect(host.querySelector(".step-counter")!.textContent).toBe("Step 6 / 6");
    expect(new URLSearchParams(location.hash.slice(1)).get("step")).toBe("5");
  });
});

describe("scenario lab builder", () => {
  it("draws one track per holder with a marker per event", () => {
    const host = open("#preset=transfer&step=0");
    expect([...host.querySelectorAll(".track-name")].map((n) => n.textContent)).toEqual(["Alice", "Bob"]);
    expect(host.querySelectorAll(".marker")).toHaveLength(3);
    expect(host.querySelectorAll(".marker-ghost")).toHaveLength(1);
    expect(host.querySelector("fieldset")).toBeNull();
    expect(host.querySelector(".segmented [aria-checked=true]")!.textContent).toBe("mint");
  });

  it("moves a marker with the keyboard and updates the result in place", () => {
    vi.useFakeTimers();
    const host = open();
    const bobMarker = host.querySelectorAll<HTMLButtonElement>(".marker")[1]!;
    const bobV2 = host.querySelectorAll(".result-row")[1]!.querySelector(".result-v2")!;
    expect(bobV2.textContent).toBe("0.20 ADA");
    bobMarker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(new URLSearchParams(location.hash.slice(1)).get("model")).toContain('"slot":89');
    expect(host.querySelectorAll(".result-row")[1]!.querySelector(".result-v2")).toBe(bobV2);
    expect(bobV2.textContent).not.toBe("0.20 ADA");
    expect(bobV2.classList.contains("flash")).toBe(true);
    expect(host.querySelector(".builder-preview")!.textContent).toContain("Bob");
  });

  it("edits the budget in ADA", () => {
    const host = open();
    const budget = host.querySelector<HTMLInputElement>(".builder-terms input")!;
    budget.value = "30";
    budget.dispatchEvent(new Event("input"));
    expect(host.querySelector(".result-balance strong")!.textContent).toBe("30.00 ADA");
    expect(new URLSearchParams(location.hash.slice(1)).get("model")).toContain('"budget":30000000');
  });
});
