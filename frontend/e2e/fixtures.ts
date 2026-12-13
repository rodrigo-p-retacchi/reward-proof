import { test as base, expect, type Page } from "@playwright/test";

/** A CIP-30 wallet stub. The simulated chain answers for it, so nothing is ever signed for real. */
export async function fakeWallet(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { cardano: unknown }).cardano = {
      lace: {
        name: "Lace",
        icon: "",
        apiVersion: "1",
        enable: async () => ({ getNetworkId: async () => 0 }),
        // Like a real wallet: once the site was allowed (the app remembers that choice), it stays allowed across reloads.
        isEnabled: async () => localStorage.getItem("reward-proof.wallet") === "lace",
      },
    };
  });
}

/** Fails the test on any request that would leave the machine: the mocked suite is offline by design. */
export async function offline(page: Page): Promise<string[]> {
  const leaks: string[] = [];
  await page.route(/blockfrost|koios|cardanoscan|workers\.dev/i, (route) => {
    leaks.push(route.request().url());
    return route.abort();
  });
  return leaks;
}

export const test = base.extend<{ leaks: string[] }>({
  leaks: async ({ page }, use) => {
    await fakeWallet(page);
    const leaks = await offline(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(leaks);
    expect(leaks, "the mocked suite must not reach the network").toEqual([]);
    expect(errors, "no uncaught errors in the page").toEqual([]);
  },
});

export { expect };

export function campaignUrl(params: Record<string, string | number> = {}): string {
  const search = new URLSearchParams({ mode: "campaign", ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  return `/?${search}`;
}

export async function connect(page: Page): Promise<void> {
  await page.locator("#connect-button").click();
  await page.getByRole("button", { name: "Lace" }).first().click();
}
