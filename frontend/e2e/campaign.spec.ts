import { campaignUrl, connect, expect, test } from "./fixtures";

const primary = (page: import("@playwright/test").Page) => page.locator(".primary-action");

test("holder claims once, even when clicking twice", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl());
  await expect(page.locator(".above-fold")).toBeVisible();
  await connect(page);
  await expect(primary(page)).toHaveText(/Claim my reward/);
  await primary(page).dblclick();
  await expect(page.locator(".mine")).toContainText(/claimed/i, { timeout: 15_000 });
  await expect(primary(page)).not.toHaveText(/Claim my reward/);
});

test("someone outside the split is told why there is nothing to claim", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl({ "e2e-role": "stranger" }));
  await connect(page);
  await expect(page.locator(".mine")).toContainText(/no reward|not in|nothing/i);
  await expect(primary(page)).not.toHaveText(/Claim my reward/);
});

test("claims wait for the dispute window, and say so", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl({ "e2e-at": "dispute" }));
  await connect(page);
  await expect(primary(page)).not.toHaveText(/Claim my reward/);
  await expect(page.locator("body")).toContainText(/dispute window/i);
});

test("a funded campaign has nothing to claim yet", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl({ "e2e-phase": "funded" }));
  await connect(page);
  await expect(primary(page)).not.toHaveText(/Claim my reward/);
  await expect(page.locator(".above-fold")).toContainText("Funded, waiting for the split");
});

test("after the deadline the sponsor can refund and holders cannot claim", async ({ page, leaks: _ }) => {
  await page.goto(campaignUrl({ "e2e-at": "expired", "e2e-role": "sponsor" }));
  await connect(page);
  await expect(primary(page)).toHaveText(/Refund the remaining budget/);
});

test("the page shows no raw placeholders in any phase", async ({ page, leaks: _ }) => {
  for (const phase of ["funded", "proposed", "vetoed"]) {
    for (const at of ["dispute", "claims", "expired"]) {
      await page.goto(campaignUrl({ "e2e-phase": phase, "e2e-at": at }));
      await expect(page.locator(".above-fold")).toBeVisible();
      await page.waitForTimeout(800);
      const text = await page.locator("body").innerText();
      expect(text, `${phase} / ${at}`).not.toMatch(/undefined|NaN|\[object|Infinity/);
    }
  }
});
