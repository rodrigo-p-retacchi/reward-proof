/**
 * Runs a whole campaign through the real web app on preprod, in a visible browser.
 * The page talks to a CIP-30 wallet whose keys stay in Node: the CLI wallet from
 * off-chain/.env, loaded by the off-chain env loader and never printed.
 *
 * Run from frontend/ while the dev server runs on :5179:
 *   npx vite-node --config e2e/preprod/vite.node.config.ts e2e/preprod/web-ui.ts
 */
import { chromium, type Page } from "@playwright/test";
import { createWalletFromEnv, loadEnv } from "reward-proof-off-chain/node";

const OFFCHAIN = new URL("../../../../reward-proof-audit/off-chain/", import.meta.url).pathname;
const SITE = process.env.SITE ?? "http://localhost:5179";
const SHOTS = "/private/tmp/claude-501/s/953631269866/scratchpad/web-ui";
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${m}`);
const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`;
  results.push(line);
  log(line);
};

const here = process.cwd();
process.chdir(OFFCHAIN);
const env = loadEnv();
if (!env.ok) throw new Error(`off-chain env is incomplete: ${env.missing.join(", ")}`);
const { wallet } = await createWalletFromEnv(env.env);
process.chdir(here);
const address = await wallet.getChangeAddress();
log(`test wallet ${address.slice(0, 20)}…${address.slice(-8)}`);
const lovelace = async () => (await wallet.getUtxos()).reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
const startBalance = await lovelace();
const txs = new Set<string>();
const startedAt = Date.now();

const browser = await chromium.launch({ headless: false, slowMo: 250 });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await context.exposeBinding("__testWallet", async (_source, method: string, args: unknown[]) => {
  const w = wallet as any;
  switch (method) {
    case "getNetworkId": return 0;
    case "getUtxos": return w.getUtxosHex();
    case "getCollateral": return w.getCollateralHex();
    case "getChangeAddress": return w.getChangeAddressHex();
    case "getUsedAddresses": return w.getUsedAddressesHex();
    case "getUnusedAddresses": return [];
    case "getRewardAddresses": return w.getRewardAddressesHex();
    case "signTx": return w.signTx(args[0], args[1] ?? false, false);
    case "submitTx": {
      const hash = await w.submitTx(args[0]);
      txs.add(hash);
      log(`submitted ${hash}`);
      return hash;
    }
    case "getExtensions": return [];
    default: throw new Error(`wallet method ${method} is not supported in the test wallet`);
  }
});
await context.addInitScript(() => {
  const call = (method: string, ...args: unknown[]) => (window as any).__testWallet(method, args);
  const api = Object.fromEntries(
    ["getNetworkId", "getUtxos", "getCollateral", "getChangeAddress", "getUsedAddresses", "getUnusedAddresses", "getRewardAddresses", "signTx", "submitTx", "getExtensions"].map((m) => [m, (...a: unknown[]) => call(m, ...a)]),
  );
  (api as any).getBalance = async () => "00";
  (api as any).experimental = { getCollateral: () => call("getCollateral") };
  (window as any).cardano = {
    ...(window as any).cardano,
    lace: {
      name: "Lace",
      apiVersion: "1.0.0",
      icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Ccircle cx='5' cy='5' r='5' fill='%23a855f7'/%3E%3C/svg%3E",
      enable: async () => {
        localStorage.setItem("test-wallet-enabled", "1");
        return api;
      },
      isEnabled: async () => localStorage.getItem("test-wallet-enabled") === "1",
    },
  };
});

const page = await context.newPage();
page.on("console", (m) => { if (m.type() === "error") log(`console error: ${m.text().slice(0, 300)}`); });
const SHOT = (n: string) => page.screenshot({ path: `${SHOTS}/claim-${n}.png`, fullPage: false });
try {
  await page.goto(`${SITE}/?campaign=${process.env.CAMPAIGN}`);
  const button = page.locator("#connect-button");
  await button.waitFor();
  if (/Connect wallet/.test(await button.innerText())) {
    await button.click();
    await page.getByRole("button", { name: /Lace/ }).first().click();
  }
  await page.waitForFunction(() => /Claim my reward/.test(document.querySelector(".primary-action")?.textContent ?? ""), null, { timeout: 120_000 });
  await page.locator(".primary-action").click();
  const started = Date.now();
  while (Date.now() - started < 240_000) {
    const mine = (await page.locator(".mine").innerText().catch(() => "")).replace(/\s+/g, " ");
    const button = await page.locator(".primary-action").innerText().catch(() => "");
    log(`button: ${button} | card: ${mine.slice(0, 400)}`);
    if (/Retry|claimed/i.test(button + mine)) break;
    await page.waitForTimeout(10_000);
  }
  await SHOT("result");
  await page.locator(".mine").scrollIntoViewIfNeeded().catch(() => {});
  await SHOT("card");
} finally {
  await browser.close();
}
