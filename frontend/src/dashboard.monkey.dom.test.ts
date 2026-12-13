import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { BAD_TEXT, buildWorld, PHASES, ROLES, settle, SHAPES, TIMES, visible, type World } from "./testkit.js";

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

function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOSTILE = [
  "",
  " ",
  "0".repeat(64),
  "f".repeat(64),
  "g".repeat(64),
  "<img src=x onerror=alert(1)>",
  "<script>window.hacked=1</script>",
  "' OR 1=1 --",
  "../../etc/passwd",
  "a".repeat(100_000),
  "\u0000‮😀",
  "9".repeat(400),
  "-1",
  "0x" + "ab".repeat(32),
];

const JUMPS = [1_000, 5_000, 30_000, 120_000, 3_600_000, 86_400_000, -1_000, -86_400_000];

let world: World | null = null;
afterEach(() => {
  vi.useRealTimers();
  world?.stop();
  world = null;
  localStorage.clear();
  document.body.replaceChildren();
});

function hasInjected(host: HTMLElement): boolean {
  return (
    host.querySelector("script, iframe, object, embed") !== null ||
    [...host.querySelectorAll("a")].some((a) => !/^https:\/\//.test(a.getAttribute("href") ?? "https://")) ||
    [...host.querySelectorAll("[onerror], [onload], [onclick]")].length > 0 ||
    [...host.querySelectorAll("img")].some((img) => img.getAttribute("src") === "x") ||
    (globalThis as { hacked?: number }).hacked === 1
  );
}

async function step(w: World, dashboardRef: { current: ReturnType<World["mount"]> }, pick: () => number): Promise<string> {
  const host = w.host;
  const kind = Math.floor(pick() * 9);
  if (kind === 0) {
    w.clock.now += JUMPS[Math.floor(pick() * JUMPS.length)]!;
    vi.advanceTimersByTime(1000);
    return "time";
  }
  if (kind === 1) {
    dashboardRef.current.refresh();
    return "refresh";
  }
  if (kind === 2) {
    dashboardRef.current.stop();
    dashboardRef.current = w.mount();
    return "remount";
  }
  if (kind === 3) {
    const connect = host.querySelector<HTMLButtonElement>("#connect-button");
    connect?.click();
    await settle(3);
    const choice = [...host.querySelectorAll<HTMLButtonElement>("dialog button")].find((b) => b.textContent?.includes("Mock"));
    choice?.click();
    return "connect";
  }
  if (kind === 4) {
    const input = host.querySelector<HTMLInputElement>("input");
    if (input) {
      input.value = HOSTILE[Math.floor(pick() * HOSTILE.length)]!;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const check = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith("Check this claim"));
      check?.click();
    }
    return "claim-check";
  }
  const all = [...host.querySelectorAll("button")].filter((b) => visible(b) && !b.closest("dialog"));
  if (all.length === 0) return "none";
  const target = all[Math.floor(pick() * all.length)]!;
  const label = target.textContent?.trim() ?? "";
  const burst = pick() < 0.3 ? 1 + Math.floor(pick() * 30) : 1;
  for (let i = 0; i < burst; i++) target.click();
  return `click:${label}`;
}

describe("dashboard monkey: random sessions", () => {
  const sessions = Array.from({ length: 60 }, (_, seed) => seed + 1);

  it.each(sessions)("seed %i keeps every invariant over 80 random steps", async (seed) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pick = generator(seed * 7919);
    const phase = PHASES[Math.floor(pick() * PHASES.length)]!;
    const role = ROLES[Math.floor(pick() * (ROLES.length - 1))]!;
    const shape = SHAPES[Math.floor(pick() * SHAPES.length)]!;
    const time = TIMES[Math.floor(pick() * TIMES.length)]!;
    world = buildWorld(phase, role, shape, time);
    const w = world;
    const dashboardRef = { current: w.mount("mock") };
    await settle();
    const trail: string[] = [];

    for (let i = 0; i < 80; i++) {
      trail.push(await step(w, dashboardRef, pick));
      await settle(4);
      const where = `seed ${seed}, step ${i}, after ${trail.slice(-5).join(" > ")}`;
      expect(w.host.textContent, where).not.toMatch(BAD_TEXT);
      expect(hasInjected(w.host), where).toBe(false);
      for (const key of ["claim", "veto", "refund"]) {
        expect(w.probe.peak[key] ?? 0, `${key} in flight. ${where}`).toBeLessThanOrEqual(1);
      }
      const live = await w.probe.client.getCampaign();
      expect(live.balance >= 0n, where).toBe(true);
      expect(live.balance <= w.initialBudget, where).toBe(true);
      expect(live.vetoes, where).toBeLessThanOrEqual(live.maxVetoes);
      const overview = await w.probe.client.getOverview();
      const claimed = overview.rewards.filter((r) => r.claimed).reduce((sum, r) => sum + r.amount, 0n);
      if (!shape.settled && overview.rewards.length > 0 && shape.rows !== "none") {
        const refunded = (w.probe.calls.refund ?? 0) > 0 && live.balance === 0n;
        if (refunded) expect(claimed + live.balance <= w.initialBudget, where).toBe(true);
        else expect(claimed + live.balance, where).toBe(w.initialBudget);
      }
      const claimClicks = trail.filter((entry) => entry.startsWith("click:Claim reward")).length;
      expect(w.probe.calls.claim ?? 0, where).toBeLessThanOrEqual(claimClicks);
      const newlyClaimed = overview.rewards.filter((r) => r.claimed).length - w.rows.filter((r) => r.claimed).length;
      expect(newlyClaimed, where).toBeLessThanOrEqual(1);
    }
  }, 30_000);
});
