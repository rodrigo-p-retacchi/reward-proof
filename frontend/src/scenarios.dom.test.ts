import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { mountScenarios } from "./scenarios.js";

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
});

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
});

describe("scenarios multi-campaign lab", () => {
  it("creates multiple independent campaigns, switches between them, and updates the URL", () => {
    const host = document.createElement("div");
    document.body.append(host);
    history.replaceState(null, "", "/?mode=scenarios#preset=late&step=0");

    mountScenarios(host);

    const select = host.querySelector<HTMLSelectElement>(".campaign-select")!;
    const newBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "New campaign")!;

    expect(select.options).toHaveLength(1);
    expect(new URLSearchParams(location.search).get("lab")).toBe("lab-1");

    const slider = host.querySelector<HTMLInputElement>(".event-editor input[type=range]")!;
    slider.value = "40";
    slider.dispatchEvent(new Event("input"));
    const root1 = host.querySelectorAll(".scenario-comparison .hash")[1]!.textContent!;

    newBtn.click();
    expect(select.options).toHaveLength(2);
    expect(select.value).toBe("lab-2");
    expect(new URLSearchParams(location.search).get("lab")).toBe("lab-2");

    const quorumBtn = host.querySelector<HTMLButtonElement>('.scenario-choices [data-preset="quorum"]')!;
    quorumBtn.click();
    expect(host.querySelector(".story-campaign")!.textContent).toBe("Simulated campaign 2");
    expect(host.querySelector(".story-title")!.textContent).toBe("Quorum threshold");

    newBtn.click();
    expect(select.options).toHaveLength(3);
    expect(select.value).toBe("lab-3");
    expect(new URLSearchParams(location.search).get("lab")).toBe("lab-3");

    select.value = "lab-1";
    select.dispatchEvent(new Event("change"));
    expect(new URLSearchParams(location.search).get("lab")).toBe("lab-1");
    expect(host.querySelector<HTMLInputElement>(".event-editor input[type=range]")!.value).toBe("40");
    expect(host.querySelectorAll(".scenario-comparison .hash")[1]!.textContent).toBe(root1);

    select.value = "lab-2";
    select.dispatchEvent(new Event("change"));
    expect(host.querySelector(".story-campaign")!.textContent).toBe("Simulated campaign 2");
    expect(host.querySelector(".story-title")!.textContent).toBe("Quorum threshold");
  });
});

describe("scenario lab navigation and counts", () => {
  it("keeps the on-chain campaign in the URL and in the back link", () => {
    const host = document.createElement("div");
    document.body.append(host);
    history.replaceState(null, "", "/?mode=scenarios&campaign=abc123#preset=late&step=0");

    mountScenarios(host);

    const params = new URLSearchParams(location.search);
    expect(params.get("campaign")).toBe("abc123");
    expect(params.get("lab")).toBe("lab-1");
    const back = [...host.querySelectorAll<HTMLAnchorElement>("a")].find((a) => a.textContent === "Back to campaign")!;
    expect(back.getAttribute("href")).toBe("./?campaign=abc123");
  });

  it("reports the same number of steps as the step-through counter", () => {
    const host = document.createElement("div");
    document.body.append(host);
    history.replaceState(null, "", "/?mode=scenarios#preset=transfer&step=0");

    mountScenarios(host);

    const counter = host.querySelector(".step-counter")!.textContent!;
    const total = Number(/\d+ \/ (\d+)/.exec(counter)![1]);
    expect(host.textContent).toContain(`${total} steps,`);
  });
});
