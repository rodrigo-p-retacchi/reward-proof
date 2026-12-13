import { expect, test } from "./fixtures";

const lab = "/?mode=scenarios";

test("first visit shows the intro with an example already loaded", async ({ page, leaks: _ }) => {
  await page.goto(lab);
  await expect(page.locator(".lab-intro")).toBeVisible();
  await expect(page.locator(".result-answer")).toContainText(/gets .* ADA/);
});

test("hiding the intro survives a reload, and What is this? brings it back", async ({ page, leaks: _ }) => {
  await page.goto(lab);
  await page.getByRole("button", { name: "Hide intro" }).click();
  await expect(page.locator(".lab-intro")).toBeHidden();
  await page.reload();
  await expect(page.locator(".lab-intro")).toBeHidden();
  await page.getByRole("button", { name: "What is this?" }).click();
  await expect(page.locator(".lab-intro")).toBeVisible();
});

test("every example loads, steps through to the end and never shows broken numbers", async ({ page, leaks: _ }) => {
  await page.goto(lab);
  const presets = page.locator("button.preset");
  await presets.first().waitFor();
  const count = await presets.count();
  expect(count).toBeGreaterThan(5);
  for (let i = 0; i < count; i++) {
    await presets.nth(i).click();
    await page.getByRole("button", { name: "Next" }).click();
    const text = await page.locator(".page.lab, main, body").first().innerText();
    expect(text, `preset ${i}`).not.toMatch(/undefined|NaN|\[object|Infinity/);
  }
});

test("bad budget values never break the page", async ({ page, leaks: _ }) => {
  await page.goto(lab);
  await page.locator("button.preset").first().waitFor();
  const budget = page.getByLabel(/budget/i).first();
  for (const value of ["0", "-5", "1e30", "12.345", "", "999999999999"]) {
    await budget.fill(value);
    await budget.press("Tab");
    const text = await page.locator("body").innerText();
    expect(text, `budget ${JSON.stringify(value)}`).not.toMatch(/NaN|Infinity|undefined|-\d+\.\d+ ADA/);
  }
});

test("switching between the lab and the campaign keeps each in its own mode", async ({ page, leaks: _ }) => {
  await page.goto("/?mode=campaign");
  await expect(page.locator(".above-fold")).toBeVisible();
  await page.getByRole("link", { name: "Scenario lab" }).click();
  await expect(page.locator(".lab-banner")).toContainText("Simulation");
  await page.goBack();
  await expect(page.locator(".above-fold")).toBeVisible();
  await expect(page.locator(".lab-banner")).toHaveCount(0);
});
