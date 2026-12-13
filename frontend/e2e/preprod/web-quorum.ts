/**
 * Runs a whole campaign through the real web app on preprod, in a visible browser.
 * The page talks to a CIP-30 wallet whose keys stay in Node: the CLI wallet from
 * off-chain/.env, loaded by the off-chain env loader and never printed.
 *
 * Run from frontend/ while the dev server runs on :5179:
 *   npx vite-node --config e2e/preprod/vite.node.config.ts e2e/preprod/web-ui.ts
 */
import { chromium, type Page } from "@playwright/test";
import { createWalletFromEnv, createWalletFromWords, loadEnv } from "reward-proof-off-chain/node";

const OFFCHAIN = process.env.OFFCHAIN_DIR ?? new URL("../../../off-chain/", import.meta.url).pathname;
const SITE = process.env.SITE ?? "http://localhost:5179";
const SHOTS = process.env.SHOTS ?? "e2e-results/preprod";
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
const { wallet, provider } = await createWalletFromEnv(env.env);
const words2 = (process.env.QUORUM_MNEMONIC_2 ?? "").trim().split(/\s+/).filter(Boolean);
if (words2.length === 0) throw new Error("QUORUM_MNEMONIC_2 is not set in off-chain/.env");
const cosigner = await createWalletFromWords(env.env, provider, words2);
process.chdir(here);
const address = await wallet.getChangeAddress();
log(`test wallet ${address.slice(0, 20)}…${address.slice(-8)}`);
const lovelace = async () => (await wallet.getUtxos()).reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
const startBalance = await lovelace();
const txs = new Set<string>();
const startedAt = Date.now();

const browser = await chromium.launch({ headless: false, slowMo: 250 });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await context.exposeBinding("__testWallet", async (_source, id: string, method: string, args: unknown[]) => {
  const w = (id === "eternl" ? cosigner : wallet) as any;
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
  const make = (id: string, name: string, color: string) => {
    const call = (method: string, ...args: unknown[]) => (window as any).__testWallet(id, method, args);
    const api: any = Object.fromEntries(
      ["getNetworkId", "getUtxos", "getCollateral", "getChangeAddress", "getUsedAddresses", "getUnusedAddresses", "getRewardAddresses", "signTx", "submitTx", "getExtensions"].map((m) => [m, (...a: unknown[]) => call(m, ...a)]),
    );
    api.getBalance = async () => "00";
    api.experimental = { getCollateral: () => call("getCollateral") };
    return {
      name,
      apiVersion: "1.0.0",
      icon: `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Ccircle cx='5' cy='5' r='5' fill='%23${color}'/%3E%3C/svg%3E`,
      enable: async () => { localStorage.setItem(`test-wallet-${id}`, "1"); return api; },
      isEnabled: async () => localStorage.getItem(`test-wallet-${id}`) === "1",
    };
  };
  (window as any).cardano = { ...(window as any).cardano, lace: make("lace", "Lace", "a855f7"), eternl: make("eternl", "Eternl", "f59e0b") };
});

const page = await context.newPage();
page.on("pageerror", (e) => log(`page error: ${e.message}`));
let shot = 0;
const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(++shot).padStart(2, "0")}-${name}.png`, fullPage: false });
const field = (p: Page, label: string) => p.locator(".deploy-field", { has: p.locator("label", { hasText: label }) }).locator("input, select").first();

async function connect(p: Page) {
  const button = p.locator("#connect-button");
  if (!/Connect wallet/.test(await button.innerText())) return;
  await button.click();
  await p.getByRole("button", { name: /Lace/ }).first().click();
  await p.waitForFunction(() => !/Connect wallet/.test(document.querySelector("#connect-button")?.textContent ?? ""), null, { timeout: 60_000 });
}

try {
  // 1. Create the campaign from the lab (or reuse one with CAMPAIGN=<id>)
  if (process.env.CAMPAIGN) {
    await page.goto(`${SITE}/?campaign=${process.env.CAMPAIGN}`);
  } else {
  await page.goto(`${SITE}/?mode=scenarios`);
  await page.getByRole("button", { name: "Deploy to preprod" }).first().click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Connect wallet" }).click().catch(() => {});
  const chooser = page.getByRole("button", { name: /Lace/ }).first();
  if (await chooser.isVisible().catch(() => false)) await chooser.click();
  await field(page, "Label").fill(`Web test ${new Date().toISOString().slice(11, 16)} UTC`);
  await field(page, "Budget (ADA)").fill("20");
  await field(page, "Min reward per leaf (ADA)").fill("2");
  await field(page, "Dispute window (s)").fill("600");
  await field(page, "Duration (s)").fill("7800");
  await field(page, "Duration (s)").fill("9000");
  await dialog.locator("select").filter({ has: page.locator("option[value=key]") }).selectOption("quorum");
  await snap("deploy-form");
  await dialog.getByRole("button", { name: "Sign & deploy to preprod" }).click();
  await dialog.getByText(/Campaign created on preprod/).waitFor({ timeout: 180_000 });
  check("create a campaign from the web", true);
  await snap("deploy-done");
  const formLocked = await field(page, "Budget (ADA)").isDisabled();
  check("the form stays locked after deploying", formLocked);
  await dialog.getByRole("link", { name: "Open the campaign" }).click();
  }

  // 2. The campaign page: own budget and the split before publishing
  await page.waitForURL(/campaign=/, { timeout: 60_000 });
  const campaignId = new URL(page.url()).searchParams.get("campaign")!;
  log(`campaign ${campaignId}`);
  await connect(page);
  const deadline = Date.now() + (process.env.CAMPAIGN ? 0 : 8 * 60_000);
  while (Date.now() < deadline) {
    const body = await page.locator("body").innerText();
    if (/Publish the split/.test(body)) break;
    await page.waitForTimeout(15_000);
    await page.getByRole("button", { name: "Refresh" }).click().catch(() => {});
  }
  await snap("campaign-before-publish");
  const top = await page.locator(".above-fold").innerText();
  check("the campaign shows its own 20 ADA budget", /20\.00 ADA/.test(top), top.split("\n").slice(0, 4).join(" | "));
  const rows = await page.locator("table tbody tr").count();
  check("the split is shown before publishing", rows > 0, `${rows} rows`);

  // 3. Publish the split with a second quorum signer
  if (!process.env.CAMPAIGN) {
  const cosign = page.locator("label", { hasText: "Eternl" }).locator("input[type=checkbox]");
  await cosign.first().check();
  check("a second signer can be picked in the browser", await cosign.first().isChecked());
  await page.waitForTimeout(5_000);
  await page.getByRole("button", { name: /Publish the split/ }).first().click();
  }
  await page.getByText(/Dispute window/).first().waitFor();
  await page.waitForFunction(() => /Claim my reward|Claims open|ends in|left/i.test(document.body.innerText), null, { timeout: 300_000 });
  await snap("published");
  const verify = page.getByRole("button", { name: /Check the split/ }).first();
  if (await verify.isVisible().catch(() => false)) {
    await verify.click();
    await page.waitForTimeout(20_000);
    const text = await page.locator("body").innerText();
    check("the published split matches a recompute", /match/i.test(text) && !/does not match|mismatch/i.test(text));
    await snap("split-checked");
  }

  // 4. The sponsor vetoes the published split; the operator publishes again
  await page.waitForTimeout(20_000);
  const veto = page.getByRole("button", { name: "Veto the split" });
  await veto.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent === "Veto the split" && !(b as HTMLButtonElement).disabled), null, { timeout: 300_000, polling: 3_000 });
  await veto.click();
  await page.waitForFunction(() => /Publish the split/.test(document.body.innerText) && !/Veto the split/.test(document.querySelector(".primary-action")?.textContent ?? ""), null, { timeout: 300_000, polling: 5_000 });
  check("the sponsor vetoes the split and it can be published again", true);
  await snap("vetoed");
  await page.waitForTimeout(20_000);
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /^Publish the split/.test(b.textContent ?? "") && !(b as HTMLButtonElement).disabled), null, { timeout: 300_000, polling: 3_000 });
  const cosign2 = page.locator("label", { hasText: "Eternl" }).locator("input[type=checkbox]");
  if (!(await cosign2.first().isChecked())) await cosign2.first().check();
  await page.waitForTimeout(5_000);
  await page.getByRole("button", { name: /Publish the split/ }).first().click();
  await page.getByText("Root published.").last().waitFor({ timeout: 300_000 });
  check("the split is published again after the veto", true);
  await snap("republished");
  log(`campaign for a later claim: ${campaignId}`);
} catch (error) {
  check("flow", false, (error as Error).message.split("\n")[0]!);
  await snap("failure").catch(() => {});
} finally {
  await page.waitForTimeout(30_000);
  const spent = startBalance - (await lovelace());
  const started = Math.floor(startedAt / 1000) - 60;
  const mine = (await (await fetch(`${SITE}/blockfrost/addresses/${address}/transactions?order=desc&count=20`)).json()) as { tx_hash: string; block_time: number }[];
  for (const t of Array.isArray(mine) ? mine : []) if (t.block_time >= started) txs.add(t.tx_hash);
  console.log(`\nRESULTS\n${results.join("\n")}\n\nADA spent so far: ${Number(spent) / 1e6}\nTransactions:\n${[...txs].map((t) => `  https://preprod.cardanoscan.io/transaction/${t}`).join("\n")}\nScreenshots: ${SHOTS}`);
  await browser.close();
}
