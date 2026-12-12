import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { recalledWallet, rememberWallet } from "./session.js";
import { buildWorld, settle, SHAPES, TIMES } from "./testkit.js";

const mockState = {
  wallets: [{ id: "lace", name: "Lace", icon: "" }],
  enabled: false,
};

vi.mock("./wallet.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./wallet.js")>();
  return {
    ...original,
    listWallets: async () => mockState.wallets,
    isWalletEnabled: async () => mockState.enabled,
  };
});

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.open = false;
  };
});

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  mockState.enabled = false;
});

describe("wallet restore and connect resilience", () => {
  it("forgets a saved wallet and skips connect when isEnabled is false", async () => {
    rememberWallet(localStorage, "lace");
    mockState.enabled = false;
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const connectSpy = vi.spyOn(world.probe.client, "connect");

    const dash = world.mount();
    await settle();

    expect(connectSpy).not.toHaveBeenCalled();
    expect(recalledWallet(localStorage)).toBeNull();
    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("Connect wallet");
    dash.stop();
  });

  it("restores a saved wallet automatically when isEnabled is true", async () => {
    rememberWallet(localStorage, "lace");
    mockState.enabled = true;
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    const connectSpy = vi.spyOn(world.probe.client, "connect");

    const dash = world.mount();
    await settle();

    expect(connectSpy).toHaveBeenCalledWith("lace");
    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).not.toBe("Connect wallet");
    dash.stop();
  });

  it("re-enables Connect and shows the timeout message if connect fails", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[1]!);
    vi.spyOn(world.probe.client, "connect").mockRejectedValueOnce(
      new Error("Lace did not respond. Open Lace, unlock it and try again."),
    );

    const dash = world.mount();
    await settle();

    const btn = world.host.querySelector<HTMLButtonElement>("#connect-button")!;
    btn.click();
    await settle();
    const laceChoice = [...world.host.querySelectorAll<HTMLButtonElement>("dialog .wallet-list button")].find(
      (b) => b.textContent === "Lace",
    )!;
    laceChoice.click();
    await settle();

    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("Connect wallet");
    expect(world.host.textContent).toContain("Lace did not respond. Open Lace, unlock it and try again.");
    dash.stop();
  });
});
