import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

for (const [name, url] of [["campaign", "/?mode=campaign"], ["lab", "/?mode=scenarios"], ["overview", "/"]] as const) {
  test(`${name} has no serious accessibility problems`, async ({ page, leaks: _ }) => {
    if (name === "overview") await page.route(/deployments\/preprod\.json/, (route) => route.continue());
    await page.goto(url);
    await page.waitForTimeout(1500);
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  });
}

test("keyboard alone reaches the main action", async ({ page, leaks: _ }) => {
  await page.goto("/?mode=campaign");
  await expect(page.locator(".primary-action")).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    if (await page.locator(".primary-action").evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error("The main action is not reachable within 25 Tab presses");
});
