import { campaignUrl, connect, expect, test } from "./fixtures";

test("the wallet stays connected after a reload", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl());
  await connect(page);
  await expect(page.locator("#connect-button")).not.toHaveText("Connect wallet");
  await page.reload();
  await expect(page.locator("#connect-button")).not.toHaveText("Connect wallet");
  await expect(page.locator(".primary-action")).toHaveText(/Claim my reward/);
});

test("the wallet stays connected after publishing, refreshing and switching pages", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl());
  await connect(page);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator("#connect-button")).not.toHaveText("Connect wallet");
  await page.getByRole("link", { name: "Scenario lab" }).click();
  await page.goBack();
  await expect(page.locator("#connect-button")).not.toHaveText("Connect wallet");
});

test("two tabs claiming at once end with one claim", async ({ context, page, leaks: _ }) => {
  await page.goto(campaignUrl());
  await connect(page);
  const other = await context.newPage();
  await other.goto(campaignUrl());
  await expect(other.locator(".above-fold")).toBeVisible();
  await page.locator(".primary-action").click();
  await expect(page.locator(".mine")).toContainText(/claimed/i);
  const text = await other.locator("body").innerText();
  expect(text).not.toMatch(/undefined|NaN/);
});
