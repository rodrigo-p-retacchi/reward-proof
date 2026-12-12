import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { deserializeAddress, MeshWallet } from "@meshsdk/core";


import { attribute } from "./attribution.js";
import { fetchLpEvents } from "./chain-attribution.js";
import { LpDemo } from "./lp.js";
import {
  type CampaignDatum,
  claimable,
  type RewardLeaf,
  treeFor,
} from "./campaign.js";
import { getBundledValidators, hasBundledBlueprint } from "./contract.js";
import {
  type CampaignEnv,
  createCampaignContractFromEnv,
  createWalletFromEnv,
  createWalletFromWords,
  DEPLOYMENT_FILE,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { submitOnce } from "./submit.js";
import {
  isQuorumRegistered,
  quorumScript,
  registerQuorum,
  type QuorumApproval,
  type QuorumScript,
  type QuorumTerms,
} from "./quorum.js";
import { chainTime, launchSettings } from "./settings.js";

// Runnable entry point for `just dev` / `npm start` and the Settings and campaign
// card commands. It submits real transactions when the blueprint is bundled and
// the required environment variables are present, and degrades to guidance
// otherwise. The blueprint is bundled from ../blueprint/plutus.json before this
// runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).
//
//   npm start                                 # status: blueprint + env + settings
//   npx tsx src/cli.ts settings-init [delayMs] # launch the Settings instance
//   npx tsx src/cli.ts pause | unpause         # propose + apply the pause flag
//   npx tsx src/cli.ts create <budgetLovelace> <disputeSec> <durationSec> [maxVetoes]
//   npx tsx src/cli.ts publish <leaves.json>
//   npx tsx src/cli.ts show | veto | refund
//   npx tsx src/cli.ts claim <index> <leaves.json>
//   npx tsx src/cli.ts quorum-init [threshold]   # 3 signers: this wallet and two generated ones
//   npx tsx src/cli.ts quorum-register          # register the quorum stake credential
//   npx tsx src/cli.ts create <budget> <disputeSec> <durationSec> [maxVetoes] quorum

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }

  const { mint, spend } = getBundledValidators();
  console.log("Bundled on-chain blueprint:");
  console.log(`  campaign (mint):  ${mint.length} hex chars`);
  console.log(`  campaign (spend): ${spend.length} hex chars`);
  console.log("");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const deployment = loadDeployment();
  if (deployment === null) {
    console.log("Environment ready. No Settings instance yet; launch one with:");
    console.log("  npx tsx src/cli.ts settings-init");
    return;
  }
  const { settings } = await createCampaignContractFromEnv({ env: env.env, deployment });
  try {
    const state = await settings.read();
    console.log(`Settings: pause_protocol = ${state.paused}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

function requireEnv(): CampaignEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createCampaignContractFromEnv({ env, deployment });
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);

  // On a local devnet, top the wallet up from the faucet so a fresh wallet has
  // funds + collateral. Amount is in ADA. No-op (and not needed) on Blockfrost.
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  const txHash = await submitOnce(built, provider);
  await waitForTx(provider, txHash, address);
  saveDeployment(deployment);

  console.log("Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${DEPLOYMENT_FILE}; campaigns are bound to it.`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();

  // The settings validator rejects a proposal that doesn't change the value.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    const proposeTx = await submitOnce(proposal.built, provider);
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposeTx}`);
    await waitForTx(provider, proposeTx, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  const applyTx = await submitOnce(apply, provider);
  await waitForTx(provider, applyTx, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${applyTx}`);
}

const CAMPAIGN_FILE = "campaign.json";
const RESERVE = 12_000_000n;
const DEVNET_CLAIM_WINDOW_MS = 30_000;
const CLAIM_WINDOW_MS = 3_600_000;

function savedCampaignId(): string {
  if (!existsSync(CAMPAIGN_FILE)) {
    throw new Error(`No campaign (${CAMPAIGN_FILE} missing). Create one first.`);
  }
  return (JSON.parse(readFileSync(CAMPAIGN_FILE, "utf-8")) as { campaignId: string }).campaignId;
}

function readLeaves(path: string): RewardLeaf[] {
  const rows = JSON.parse(readFileSync(path, "utf-8")) as {
    pkh: string;
    skh: string;
    amount: string;
  }[];
  return rows.map((row, index) => ({
    index,
    pkh: row.pkh,
    skh: row.skh,
    amount: BigInt(row.amount),
  }));
}

async function submit(
  built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string },
  provider: Parameters<typeof waitForTx>[0],
  address: string,
): Promise<string> {
  await built.sign();
  await submitOnce(built, provider);
  await waitForTx(provider, built.txHash, address);
  return built.txHash;
}

const QUORUM_FILE = "quorum.json";
const QUORUM_ENV = ["QUORUM_MNEMONIC_2", "QUORUM_MNEMONIC_3"];

function readQuorumTerms(): QuorumTerms {
  if (!existsSync(QUORUM_FILE)) {
    throw new Error(`No quorum (${QUORUM_FILE} missing). Create one first: npx tsx src/cli.ts quorum-init <threshold>`);
  }
  return JSON.parse(readFileSync(QUORUM_FILE, "utf-8")) as QuorumTerms;
}

async function quorumContext() {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const quorum: QuorumScript = quorumScript(readQuorumTerms(), network);
  return { env, wallet, provider, network, quorum };
}

async function quorumWallets(env: CampaignEnv, provider: Parameters<typeof createWalletFromWords>[1], primary: MeshWallet) {
  const wallets = new Map<string, MeshWallet>();
  const own = deserializeAddress(await primary.getChangeAddress()).pubKeyHash;
  wallets.set(own, primary);
  for (const name of QUORUM_ENV) {
    const words = (process.env[name] ?? "").trim();
    if (!words) continue;
    const wallet = await createWalletFromWords(env, provider, words.split(/\s+/));
    wallets.set(deserializeAddress(await wallet.getChangeAddress()).pubKeyHash, wallet);
  }
  return wallets;
}

async function quorumInit(thresholdArg: string | undefined): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const threshold = Number(thresholdArg ?? "2");
  for (const name of QUORUM_ENV) {
    let words = (process.env[name] ?? "").trim();
    if (!words) {
      words = (MeshWallet.brew() as string[]).join(" ");
      appendFileSync(".env", `\n${name}=${words}\n`, { mode: 0o600 });
      chmodSync(".env", 0o600);
      process.env[name] = words;
    }
  }
  const wallets = await quorumWallets(env, provider, wallet);
  const signers = [...wallets.keys()];
  const terms: QuorumTerms = { signers, threshold };
  const quorum = quorumScript(terms, await resolveNetwork(env, provider));
  writeFileSync(QUORUM_FILE, `${JSON.stringify(terms, null, 2)}\n`);
  console.log(`Quorum ${threshold} of ${signers.length}`);
  signers.forEach((signer) => console.log(`  signer ${signer}`));
  console.log(`  script hash ${quorum.scriptHash}`);
  console.log(`  reward address ${quorum.rewardAddress}`);
}

async function quorumRegister(): Promise<void> {
  const { wallet, provider, network, quorum } = await quorumContext();
  if (await isQuorumRegistered(provider, quorum)) {
    console.log("The quorum credential is already registered.");
    return;
  }
  const built = await registerQuorum({ provider, network, wallet }, quorum);
  const txHash = await submit(built, provider, await wallet.getChangeAddress());
  console.log(`Quorum credential registered. tx: ${txHash}`);
}

async function loadCampaign() {
  const ctx = await connect();
  const found = await ctx.contract.fetchCampaign(savedCampaignId());
  if (found === undefined) throw new Error("Campaign UTxO not found on chain");
  return { ...ctx, ...found };
}

function describe(datum: CampaignDatum, balance: bigint): void {
  console.log(`campaign ${datum.campaignId}`);
  console.log(`  phase: ${datum.phase.kind}`);
  console.log(`  claimable: ${balance}`);
  console.log(`  vetoes: ${datum.vetoes}/${datum.maxVetoes}`);
  console.log(`  operator: ${datum.operator.kind} ${datum.operator.hash}`);
  console.log(`  claim deadline: ${new Date(datum.claimDeadline).toISOString()}`);
  if (datum.phase.kind === "proposed") {
    console.log(`  root: ${datum.phase.root}`);
    console.log(`  dispute end: ${new Date(datum.phase.disputeEnd).toISOString()}`);
  }
}

const MANIFEST_FILE = "../deployments/preprod.json";

async function lpContext() {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  return { lp: new LpDemo({ provider, network, wallet }), provider, wallet };
}

async function lpMint(specs: string[]): Promise<void> {
  const { lp, provider, wallet } = await lpContext();
  const holders = specs.map((spec) => {
    const [address, qty] = spec.split(":");
    return { address: address!, qty: BigInt(qty!) };
  });
  const txHash = await submit(await lp.mint(holders), provider, await wallet.getChangeAddress());
  console.log(`Minted LP ${(await lp.token()).unit}`);
  console.log(`  tx: ${txHash}`);
}

async function lpSend(address: string, qty: string): Promise<void> {
  const { lp, provider, wallet } = await lpContext();
  const txHash = await submit(await lp.send(address, BigInt(qty)), provider, await wallet.getChangeAddress());
  console.log(`Sent ${qty} LP. tx: ${txHash}`);
}

async function lpBurn(qty: string): Promise<void> {
  const { lp, provider, wallet } = await lpContext();
  const txHash = await submit(await lp.burn(BigInt(qty)), provider, await wallet.getChangeAddress());
  console.log(`Burned ${qty} LP. tx: ${txHash}`);
}

async function manifest(budget: string, lpUnit: string): Promise<void> {
  const deployment = loadDeployment();
  if (deployment === null) throw new Error("No Settings deployment (settings.json missing).");
  const campaignId = savedCampaignId();
  const { provider } = await createWalletFromEnv(requireEnv());
  const { datum } = await loadCampaign();
  const quorum = datum.operator.kind === "script" && existsSync(QUORUM_FILE) ? readQuorumTerms() : undefined;
  const events = await fetchLpEvents(provider, lpUnit);
  const toSlot = Number((await provider.get("blocks/latest")).slot);
  const options = { budget: BigInt(budget), fromSlot: 0, toSlot };
  const leaves = attribute(events, options);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(
    MANIFEST_FILE,
    `${JSON.stringify(
      {
        campaignId,
        settings: deployment,
        attribution: { lpUnit, fromSlot: options.fromSlot, toSlot, budget },
        ...(quorum ? { quorum } : {}),
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    "leaves.json",
    `${JSON.stringify(leaves.map((l) => ({ pkh: l.pkh, skh: l.skh, amount: l.amount.toString() })), null, 2)}\n`,
  );
  console.log(`${events.length} LP events, ${leaves.length} leaves, root ${treeFor(leaves).root}`);
  console.log(`wrote ${MANIFEST_FILE} and leaves.json`);
}

async function create(args: string[]): Promise<void> {
  const [budget, disputeSec, durationSec, maxVetoes, mode] = args;
  const { contract, wallet, provider } = await connect();
  const operator =
    mode === "quorum" ? quorumScript(readQuorumTerms(), await resolveNetwork(requireEnv(), provider)).credential : undefined;
  const address = await wallet.getChangeAddress();
  const devnet = await topupOnDevnet(provider, address, "10000");
  if (devnet) console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  const now = await chainTime(provider);
  const { built, campaignId } = await contract.create({
    budget: BigInt(budget!),
    reserve: RESERVE,
    disputeWindow: Number(disputeSec) * 1000,
    minClaimWindow: devnet ? DEVNET_CLAIM_WINDOW_MS : CLAIM_WINDOW_MS,
    claimDeadline: now + Number(durationSec) * 1000,
    maxVetoes: Number(maxVetoes ?? "2"),
    operator,
  });
  const txHash = await submit(built, provider, address);
  writeFileSync(CAMPAIGN_FILE, `${JSON.stringify({ campaignId }, null, 2)}\n`);
  console.log(`Campaign created: ${campaignId}`);
  console.log(`  tx: ${txHash}`);
}

async function show(): Promise<void> {
  const { datum, utxo } = await loadCampaign();
  describe(datum, claimable(datum, utxo));
}

async function publish(path: string): Promise<void> {
  const { contract, provider, wallet, utxo, datum } = await loadCampaign();
  const leaves = readLeaves(path);
  const tree = treeFor(leaves);
  const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n);
  const root = { root: tree.root, totalLeaves: leaves.length, totalAmount: total };
  let approval: QuorumApproval | undefined;
  let signers: MeshWallet[] | undefined;
  if (datum.operator.kind === "script") {
    const env = requireEnv();
    const quorum = quorumScript(readQuorumTerms(), await resolveNetwork(env, provider));
    const wallets = await quorumWallets(env, provider, wallet);
    const approvers = quorum.terms.signers.filter((signer) => wallets.has(signer)).slice(0, quorum.terms.threshold);
    approval = { quorum, approvers };
    signers = [wallet, ...approvers.map((approver) => wallets.get(approver)!).filter((w) => w !== wallet)];
    console.log(`Quorum approvals: ${approvers.length} (threshold ${quorum.terms.threshold} of ${quorum.terms.signers.length})`);
  }
  const { built, disputeEnd } = await contract.publishRoot(utxo, root, approval);
  if (signers) await built.sign({ signers });
  const txHash = await submit(built, provider, await wallet.getChangeAddress());
  console.log(`Root published: ${tree.root}`);
  console.log(`  tx: ${txHash}`);
  console.log(`  claims open at ${new Date(disputeEnd).toISOString()}`);
}

async function veto(): Promise<void> {
  const { contract, provider, wallet, utxo } = await loadCampaign();
  const built = await contract.veto(utxo);
  const txHash = await submit(built, provider, await wallet.getChangeAddress());
  console.log(`Root vetoed. tx: ${txHash}`);
}

async function claim(index: string, path: string): Promise<void> {
  const { contract, provider, wallet, datum } = await loadCampaign();
  const leaves = readLeaves(path);
  const leaf = leaves[Number(index)];
  if (leaf === undefined) throw new Error(`No leaf ${index} in ${path}`);
  const proof = treeFor(leaves).proofFor(leaf.index);
  await waitUntil(provider, contract.claimFrom(datum, await chainTime(provider)));
  const current = await loadCampaign();
  const built = await contract.claim(current.utxo, leaf, proof);
  const txHash = await submit(built, provider, await wallet.getChangeAddress());
  console.log(`Claimed ${leaf.amount} for ${leaf.pkh}. tx: ${txHash}`);
}

async function refund(): Promise<void> {
  const { contract, provider, wallet, datum } = await loadCampaign();
  await waitUntil(provider, datum.claimDeadline + 1000);
  const built = await contract.refund((await loadCampaign()).utxo);
  const txHash = await submit(built, provider, await wallet.getChangeAddress());
  console.log(`Campaign refunded. tx: ${txHash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "create":
      if (args.length < 3) {
        throw new Error("usage: create <budgetLovelace> <disputeSec> <durationSec> [maxVetoes]");
      }
      await create(args);
      break;
    case "lp-mint":
      if (args.length < 1) throw new Error("usage: lp-mint <address:qty>...");
      await lpMint(args);
      break;
    case "lp-send":
      if (args.length < 2) throw new Error("usage: lp-send <address> <qty>");
      await lpSend(args[0]!, args[1]!);
      break;
    case "lp-burn":
      if (args.length < 1) throw new Error("usage: lp-burn <qty>");
      await lpBurn(args[0]!);
      break;
    case "manifest":
      if (args.length < 2) throw new Error("usage: manifest <budgetLovelace> <lpUnit>");
      await manifest(args[0]!, args[1]!);
      break;
    case "show":
      await show();
      break;
    case "publish":
      if (args.length < 1) throw new Error("usage: publish <leaves.json>");
      await publish(args[0]!);
      break;
    case "veto":
      await veto();
      break;
    case "claim":
      if (args.length < 2) throw new Error("usage: claim <index> <leaves.json>");
      await claim(args[0]!, args[1]!);
      break;
    case "refund":
      await refund();
      break;
    case "quorum-init":
      await quorumInit(args[0]);
      break;
    case "quorum-register":
      await quorumRegister();
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | settings-init | pause | unpause | create | lp-mint | lp-send | lp-burn | manifest | show | publish | veto | claim | refund | quorum-init | quorum-register",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
