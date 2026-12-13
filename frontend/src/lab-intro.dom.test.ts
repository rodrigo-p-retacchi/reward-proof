import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { holderName, holderOfKey } from "./lab-format.js";
import { plainAnswer } from "./lab-result.js";
import { split } from "./scenario-engine.js";
import { example } from "./scenario-presets.js";
import { INTRO_EXAMPLES, INTRO_KEY, LAB_INTRO, mountScenarios } from "./scenarios.js";

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

afterEach(() => {
  document.body.innerHTML = "";
  document.body.className = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
});

function open(hash = ""): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  history.replaceState(null, "", `/?mode=scenarios${hash}`);
  mountScenarios(host, { client: { createCampaign: async () => ({}) } as never });
  return host;
}

const intro = (host: HTMLElement) => host.querySelector<HTMLElement>(".lab-intro")!;
const whatIsThis = (host: HTMLElement) => [...host.querySelectorAll("button")].find((b) => b.textContent === "What is this?")!;

describe("scenario lab intro", () => {
  it("shows on a first visit with one line, three steps and three examples", () => {
    const host = open();
    expect(intro(host).hidden).toBe(false);
    expect(intro(host).querySelector("h2")!.textContent).toBe(LAB_INTRO);
    expect([...intro(host).querySelectorAll(".intro-steps li")].map((li) => li.textContent)).toEqual([
      "Pick an example",
      "Change the numbers",
      "See who gets paid and why",
    ]);
    expect([...intro(host).querySelectorAll(".intro-example-title")].map((n) => n.textContent)).toEqual(INTRO_EXAMPLES.map((e) => e.title));
    expect(whatIsThis(host).hidden).toBe(true);
  });

  it("hides after dismiss and stays hidden on the next visit", () => {
    let host = open();
    intro(host).querySelector<HTMLButtonElement>(".intro-close")!.click();
    expect(intro(host).hidden).toBe(true);
    expect(localStorage.getItem(INTRO_KEY)).toBe("hidden");
    expect(document.activeElement).toBe(whatIsThis(host));
    document.body.innerHTML = "";
    host = open();
    expect(intro(host).hidden).toBe(true);
    expect(whatIsThis(host).hidden).toBe(false);
  });

  it("reopens from What is this?", () => {
    localStorage.setItem(INTRO_KEY, "hidden");
    const host = open();
    whatIsThis(host).click();
    expect(intro(host).hidden).toBe(false);
    expect(whatIsThis(host).getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem(INTRO_KEY)).toBeNull();
  });

  it("loads the matching preset from each example card", () => {
    const host = open();
    for (const item of INTRO_EXAMPLES) {
      intro(host).querySelector<HTMLButtonElement>(`.intro-example[data-preset="${item.preset}"]`)!.click();
      expect(host.querySelector(`.preset[data-preset="${item.preset}"]`)!.getAttribute("aria-pressed")).toBe("true");
      expect(location.hash).toContain(`preset=${item.preset}`);
    }
  });

  it("has a preset loaded on the first visit", () => {
    const host = open();
    expect(host.querySelector('.preset[data-preset="late"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll(".result-row").length).toBeGreaterThan(0);
  });

  it("offers a clear way out: deploy for real, or back to the overview", () => {
    const host = open();
    const exits = host.querySelector(".result-exits")!;
    expect([...exits.children].map((n) => n.textContent)).toEqual(["Make it real: Deploy to preprod", "Back to overview"]);
    expect(exits.querySelector("a")!.getAttribute("href")).toBe("./");
  });
});

describe("plain answer next to the result", () => {
  it("matches the computed split for the early vs late example", () => {
    const model = example("late");
    const v2 = split(model, 2);
    const top = [...v2.breakdown].sort((a, b) => Number(b.amount - a.amount))[0]!;
    const text = plainAnswer(model);
    expect(text).toContain(holderName(holderOfKey(top.pkh)));
    expect(text).toContain(`${(Number(top.amount) / 1_000_000).toFixed(2)} ADA`);
    expect(text).toMatch(/because they held \d+(\.\d)?% of all LP-time/);
  });

  it("is shown in the result panel and follows the model", () => {
    const host = open();
    expect(host.querySelector(".result-answer")!.textContent).toBe(plainAnswer(example("late")));
  });

  it("says nobody is paid when no LP was held", () => {
    expect(plainAnswer({ ...example("late"), events: [] })).toBe("Nobody gets paid yet: no LP was held during the window.");
  });

  it("keeps the roots in a closed technical view", () => {
    const host = open();
    const tech = host.querySelector<HTMLDetailsElement>(".lab-tech")!;
    expect(tech.open).toBe(false);
    expect(tech.querySelector(".scenario-comparison")).not.toBeNull();
    expect(host.querySelector(".result-head")!.textContent).toBe("HolderBy LP addedBy LP × time");
  });
});
