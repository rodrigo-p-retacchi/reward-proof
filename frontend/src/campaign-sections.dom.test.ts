import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { readOpenSections, writeOpenSections } from "./tech-sections.js";
import { buildWorld, settle, SHAPES, TIMES, type World } from "./testkit.js";

const JARGON = /\bleaf\b|\bleaves\b|bitmap|datum|merkle|lovelace/i;
let world: World | null = null;

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
});

afterEach(() => {
  world?.stop();
  world = null;
  history.replaceState(null, "", "/");
});

async function open(role: "holder" | "disconnected" | "sponsor-only", time: number = TIMES[5]): Promise<World> {
  world = buildWorld("proposed", role, SHAPES[0]!, time);
  world.mount(role === "disconnected" ? undefined : "mock");
  await settle();
  return world;
}

/** Text a visitor sees without opening anything: skips closed sections, hidden nodes and dialogs. */
function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof HTMLElement)) return "";
  if (node.hidden || node instanceof HTMLDialogElement) return "";
  if (node instanceof HTMLDetailsElement && !node.open) {
    return visibleText(node.querySelector("summary")!);
  }
  return [...node.childNodes].map(visibleText).join(" ");
}

describe("technical sections on the campaign page", () => {
  it("starts with every section closed, in the agreed order", async () => {
    const { host } = await open("disconnected");
    const sections = [...host.querySelectorAll<HTMLDetailsElement>("details.tech-section")];
    expect(sections.map((d) => d.querySelector(".tech-title")!.textContent)).toEqual([
      "How the split was computed",
      "Check a real claim",
      "Protocol settings",
      "On-chain details",
    ]);
    expect(sections.every((d) => !d.open)).toBe(true);
    for (const details of sections) {
      const body = details.querySelector(".tech-body")!;
      expect(body.getAttribute("role")).toBe("region");
      expect(host.querySelector(`#${body.getAttribute("aria-labelledby")}`)!.textContent).toBe(details.querySelector(".tech-title")!.textContent);
      expect(details.querySelector(".tech-line")!.textContent!.length).toBeGreaterThan(20);
    }
  });

  it("opens the sections named in the URL hash", async () => {
    history.replaceState(null, "", "/?campaign=x#open=settings,on-chain");
    const { host } = await open("disconnected");
    const openIds = [...host.querySelectorAll<HTMLDetailsElement>("details.tech-section")].filter((d) => d.open).map((d) => d.dataset.section);
    expect(openIds).toEqual(["settings", "on-chain"]);
  });

  it("writes the open sections back to the hash so the link can be shared", async () => {
    const { host } = await open("disconnected");
    const settings = host.querySelector<HTMLDetailsElement>('[data-section="settings"]')!;
    settings.open = true;
    settings.dispatchEvent(new Event("toggle"));
    expect(location.hash).toBe("#open=settings");
    settings.open = false;
    settings.dispatchEvent(new Event("toggle"));
    expect(location.hash).toBe("");
  });

  it("reads and writes the hash without losing other keys", () => {
    expect([...readOpenSections("#open=split,nope,check-claim")]).toEqual(["split", "check-claim"]);
    expect(writeOpenSections("#x=1", new Set(["on-chain", "split"]))).toBe("#x=1&open=split,on-chain");
  });

  it("keeps the technical terms inside the closed sections", async () => {
    const { host } = await open("holder");
    const shown = visibleText(host);
    expect(shown.match(new RegExp(`.{0,40}(${JARGON.source}).{0,40}`, "gi")) ?? []).toEqual([]);
    const aboveFold = visibleText(host.querySelector(".above-fold")!);
    expect(aboveFold).toContain("Still to claim");
    expect(aboveFold).not.toMatch(/\broot\b/i);
    host.querySelector<HTMLDetailsElement>('[data-section="on-chain"]')!.open = true;
    expect(visibleText(host)).toMatch(/Merkle root/);
  });
});

describe("one primary action for the current phase", () => {
  it("asks a visitor without a wallet to connect", async () => {
    const { host } = await open("disconnected");
    const primary = host.querySelector<HTMLButtonElement>(".hero .primary-action")!;
    expect(primary.textContent).toBe("Connect wallet");
    expect(primary.disabled).toBe(false);
  });

  it("offers the claim to a holder once claims are open, and runs it once", async () => {
    const { host, probe } = await open("holder");
    const primary = host.querySelector<HTMLButtonElement>(".hero .primary-action")!;
    expect(primary.textContent).toBe("Claim my reward");
    primary.click();
    primary.click();
    await settle();
    expect(probe.calls.claim).toBe(1);
    expect(primary.textContent).not.toBe("Claim my reward");
  });

  it("offers a dispute to a holder during the dispute window", async () => {
    const { host } = await open("holder", TIMES[2]);
    const primary = host.querySelector<HTMLButtonElement>(".hero .primary-action")!;
    const disputeOpen = !host.querySelector<HTMLElement>(".dispute-open-wrap")!.hidden;
    expect(primary.textContent).toBe(disputeOpen ? "Dispute the split" : "Check the split");
  });

  it("offers the refund to the sponsor after the deadline", async () => {
    const { host } = await open("sponsor-only", TIMES[8]);
    expect(host.querySelector<HTMLButtonElement>(".hero .primary-action")!.textContent).toBe("Refund the remaining budget");
  });
});
