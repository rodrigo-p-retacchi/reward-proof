import { expect, test } from "./fixtures";

for (const url of ["/", "/?mode=campaign", "/?mode=scenarios"]) {
  test(`no sideways scrolling on a phone: ${url}`, async ({ page, leaks: _ }) => {
    await page.goto(url);
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
