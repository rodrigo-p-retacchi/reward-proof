import { campaignUrl, connect, expect, test } from "./fixtures";

const primary = (page: import("@playwright/test").Page) => page.locator(".primary-action");

for (const [fail, said] of [
  ["reject", /declined|cancel|rejected/i],
  ["network", /network|connection|reach/i],
] as const) {
  test(`a ${fail} failure explains itself and the claim can be retried`, async ({ page, leaks: _ }) => {
    await page.goto(campaignUrl({ "e2e-fail": fail }));
    await connect(page);
    await expect(primary(page)).toHaveText(/Claim my reward/);
    await primary(page).click();
    const card = page.locator(".mine");
    await expect(card).toContainText(said);
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/TypeError|at .*\.ts:\d+|\{"|undefined/);
    await expect(primary(page)).toBeEnabled();
    await primary(page).click();
    await expect(card).toContainText(/claimed/i);
  });
}

test("a slow claim shows what it is waiting for instead of freezing", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl({ "e2e-fail": "slow" }));
  await connect(page);
  await primary(page).click();
  await expect(primary(page)).toBeDisabled();
  await expect(primary(page)).not.toHaveText(/^Claim my reward$/);
  await page.waitForTimeout(2_000);
  await expect(primary(page)).toContainText(/\S/);
});
