/**
 * Drives the same client the web app uses through a whole campaign on preprod, with the CLI
 * wallet from off-chain/.env (loaded by the off-chain env loader, never printed).
 *
 * Run from frontend/:  npx vite-node --config e2e/preprod/vite.node.config.ts e2e/preprod/web-flow.ts
 * Steps: create -> publish -> wait for the dispute window -> claim -> claim again -> stranger claim
 * -> check the split -> refund after the deadline. Prints every tx hash and the ADA spent.
 */
import { MeshWallet, deserializeAddress } from "@meshsdk/core";
import { ChainCampaignClient } from "../../src/client.chain.ts";
import { parseDeployment } from "../../src/deployment.ts";
import { readableError } from "../../src/format.ts";
import { createWalletFromEnv, createWalletFromWords, loadEnv } from "reward-proof-off-chain/node";

const OFFCHAIN = new URL("../../../../reward-proof-audit/off-chain/", import.meta.url).pathname;
const SITE = "https://reward-proof.rpr-site.workers.dev";
const log = (step: string, detail = "") => console.log(`${new Date().toISOString().slice(11, 19)}  ${step}${detail ? "  " + detail : ""}`);
const memory = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v), removeItem: (k: string) => memory.delete(k) };

process.chdir(OFFCHAIN);
const env = loadEnv();
if (!env.ok) throw new Error(`off-chain env is incomplete: ${env.missing.join(", ")}`);
const { wallet, provider } = await createWalletFromEnv(env.env);
const address = await wallet.getChangeAddress();
const deployment = parseDeployment(await (await fetch(`${SITE}/deployments/preprod.json`)).json());
const makeClient = (w: unknown) =>
  new ChainCampaignClient({ blockfrostUrl: `${SITE}/blockfrost`, loadDeployment: async () => deployment, enableWallet: async () => w } as any);

const lovelace = async () => (await wallet.getUtxos()).reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
const startBalance = await lovelace();
const txs: string[] = [];
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push([name, ok, detail]);
  log(ok ? "PASS" : "FAIL", `${name}${detail ? " — " + detail : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const client = makeClient(wallet);
client.onProgress = (m) => log("   ·", m);
await client.connect("cli");
log("wallet", `${address.slice(0, 20)}…${address.slice(-8)}`);

const created = await client.createCampaign({
  label: "Automated web-flow test",
  budget: 6_000_000n,
  disputeSec: 600,
  durationSec: 5_400,
  maxVetoes: 0,
  attributionVersion: 2,
  minRewardPerLeaf: 2_000_000n,
  operatorMode: "key",
  operatorKey: deserializeAddress(address).pubKeyHash,
} as any);
txs.push(created.txHash);
log("created", `${created.campaignId} tx ${created.txHash}`);
client.selectCampaign(created.campaignId);

for (let i = 0; i < 40; i++) {
  try {
    const o = await client.getOverview();
    if (o.campaign) break;
  } catch {}
  await sleep(15_000);
}
const before = await client.getOverview();
check("campaign appears with its own budget", before.campaign.balance >= 6_000_000n, `balance ${before.campaign.balance}`);
check("split shown before publishing", before.rewards.length > 0, `${before.rewards.length} holders`);
const mine = before.rewards.find((r) => r.address === address);
log("my share", mine ? `${Number(mine.amount) / 1e6} ADA` : "none (this wallet did not hold the LP token)");

const published = await client.publishRoot([]);
txs.push(published);
log("published", published);
await client.confirmPublish!(published, () => {});
const root = await client.verifyRoot();
check("the published split matches a fresh recompute", root.matches, `published ${root.publishedTotal} computed ${root.computedTotal}`);

const after = await client.getOverview();
const waitMs = Math.max(0, (after.campaign.disputeEnd ?? 0) - Date.now()) + 30_000;
log("waiting for the dispute window", `${Math.round(waitMs / 60_000)} min`);
await sleep(waitMs);

if (mine) {
  const claimed = await client.claim();
  txs.push(claimed);
  log("claimed", claimed);
  await client.confirmClaim!(claimed, () => {});
  const reward = await client.getMyReward();
  check("claim lands and the reward shows as claimed", reward?.claimed === true);
  try {
    await client.claim();
    check("a second claim is refused", false, "it went through");
  } catch (error) {
    check("a second claim is refused", true, readableError(error));
  }
} else {
  check("claim", false, "this wallet has no share, so claim could not be tested");
}

const stranger = await createWalletFromWords(env.env, provider, MeshWallet.brew() as string[]);
const outsider = makeClient(stranger);
outsider.selectCampaign(created.campaignId);
await outsider.connect("stranger");
try {
  await outsider.claim();
  check("a wallet outside the split cannot claim", false, "it went through");
} catch (error) {
  check("a wallet outside the split cannot claim", true, readableError(error));
}

const deadline = (await client.getOverview()).campaign.claimDeadline;
const refundWait = Math.max(0, deadline - Date.now()) + 60_000;
log("waiting for the claim deadline", `${Math.round(refundWait / 60_000)} min`);
await sleep(refundWait);
const refunded = await client.refund();
txs.push(refunded);
log("refunded", refunded);
check("sponsor refund after the deadline", /^[0-9a-f]{64}$/.test(refunded));

await sleep(60_000);
const spent = startBalance - (await lovelace());
console.log("\nRESULTS");
for (const [name, ok, detail] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`);
console.log(`\nADA spent: ${Number(spent) / 1e6}\nTransactions:\n${txs.map((t) => `  https://preprod.cardanoscan.io/transaction/${t}`).join("\n")}`);
