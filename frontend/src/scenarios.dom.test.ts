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
    expect(new URLSearchParams(location.search).get("campaign")).toBe("lab-1");

    const slider = host.querySelector<HTMLInputElement>("fieldset input[type=range]")!;
    slider.value = "40";
    slider.dispatchEvent(new Event("input"));
    const root1 = host.querySelectorAll(".scenario-comparison .hash")[1]!.textContent!;

    newBtn.click();
    expect(select.options).toHaveLength(2);
    expect(select.value).toBe("lab-2");
    expect(new URLSearchParams(location.search).get("campaign")).toBe("lab-2");

    const quorumBtn = [...host.querySelectorAll<HTMLButtonElement>(".scenario-choices button")].find((b) => b.textContent === "quorum")!;
    quorumBtn.click();
    expect(host.textContent).toContain("Campaign 2: Try one approval");

    newBtn.click();
    expect(select.options).toHaveLength(3);
    expect(select.value).toBe("lab-3");
    expect(new URLSearchParams(location.search).get("campaign")).toBe("lab-3");

    select.value = "lab-1";
    select.dispatchEvent(new Event("change"));
    expect(new URLSearchParams(location.search).get("campaign")).toBe("lab-1");
    expect(host.querySelector<HTMLInputElement>("fieldset input[type=range]")!.value).toBe("40");
    expect(host.querySelectorAll(".scenario-comparison .hash")[1]!.textContent).toBe(root1);

    select.value = "lab-2";
    select.dispatchEvent(new Event("change"));
    expect(host.textContent).toContain("Campaign 2: Try one approval");
  });
});
