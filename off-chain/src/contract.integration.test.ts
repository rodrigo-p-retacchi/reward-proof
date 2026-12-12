import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, mConStr0, MeshWallet, mint, output, pubKeyAddress, resolveNativeScriptHash, serializeAddressObj, TxBuilder, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { attribute, type LpEvent } from "./attribution.js";
import { CampaignContract, receiptName, treeFor } from "./campaign.js";
import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import type { BuiltTx } from "@meshsdk/core";

import { chainTime, launchSettings, ProtocolSettings } from "./settings.js";

// End-to-end integration test against a real local devnet (Yaci DevKit): launch
// Settings, fund two campaigns, publish, veto, republish, pause the protocol,
// claim under the pause, reject a double claim, and refund. It is gated so it
// runs ONLY when a devnet is available and the on-chain blueprint has been built:
//
//   • INDEXER_URL — written to ../.env by `just -f devnet/Justfile dev`, or
//     exported by the devnet component's ephemeral `just test`.
//   • a bundled blueprint — produced by the on-chain `just build`.
//
// Otherwise it skips, so `just test` stays green with no devnet. This file ends
// in `.test.ts`, so it is excluded from the library build (tsconfig) and never
// reaches the importable package.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

// When set (by the end-to-end CI smoke test), a skip is a failure — but only
// once a devnet is actually live (INDEXER_URL set). See the plain MeshJS
// template's integration test for the reasoning.
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Reward campaigns on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sign a built transaction with its payer and submit it. Returns the tx hash. */
async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

async function topup(provider: YaciProvider, address: string, ada: string, tries = 15): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      await provider.addressTopup(address, ada);
      return;
    } catch (error) {
      lastError = error;
      await wait(2000);
    }
  }
  throw lastError;
}

/** Poll `fn` until `ok(result)` or we run out of tries. */
async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

(canRun ? describe : describe.skip)("Reward campaigns on a Yaci devnet", () => {
  it("runs the full campaign cycle", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();

    await topup(provider, address, "10");
    await topup(provider, address, "10000");
    await topup(provider, address, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(address),
      (utxos) => utxos.length >= 3,
    );

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: words,
      },
      provider,
    );
    const common = { provider, wallet, network };

    const launch = await launchSettings({ ...common, applyDelay: 0 });
    await waitForTx(provider, await signAndSubmit(launch.built));
    const settings = new ProtocolSettings({ ...common, deployment: launch.deployment });
    expect(await settings.read()).toEqual({ paused: false, pending: null });

    const contract = new CampaignContract({
      ...common,
      settings: settings.ref,
      ttlMs: 10_000,
    });

    const holder = (n: number) => `${n.toString(16).padStart(2, "0")}`.repeat(28);
    const none = "00".repeat(28);
    const events: LpEvent[] = [
      {
        txHash: "a1",
        slot: 10,
        mints: [
          { pkh: holder(1), skh: none, qty: 60n },
          { pkh: holder(2), skh: none, qty: 30n },
          { pkh: holder(3), skh: none, qty: 10n },
        ],
        burns: [],
      },
    ];
    const leaves = attribute(events, { budget: 30_000_000n, fromSlot: 0, toSlot: 100 });
    expect(leaves.map((l) => l.amount)).toEqual([18_000_000n, 9_000_000n, 3_000_000n]);
    const tree = treeFor(leaves);
    const root = { root: tree.root, totalLeaves: leaves.length, totalAmount: 30_000_000n };

    const terms = {
      budget: 30_000_000n,
      reserve: 5_000_000n,
      disputeWindow: 15_000,
      minClaimWindow: 10_000,
      claimDeadline: (await chainTime(provider)) + 420_000,
      maxVetoes: 2,
    };
    const createA = await contract.create({ ...terms, maxVetoes: 1 });
    await waitForTx(provider, await signAndSubmit(createA.built), address);
    const createB = await contract.create(terms);
    await waitForTx(provider, await signAndSubmit(createB.built), address);

    const fresh = async (id: string) => {
      const found = await poll(
        () => contract.fetchCampaign(id),
        (value) => value !== undefined,
      );
      return found!;
    };

    const publish1 = await contract.publishRoot((await fresh(createA.campaignId)).utxo, root);
    await waitForTx(provider, await signAndSubmit(publish1.built), address);
    const proposed = await fresh(createA.campaignId);
    expect(proposed.datum.phase.kind).toBe("proposed");

    const strangerWords = MeshWallet.brew();
    const stranger = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: Array.isArray(strangerWords) ? strangerWords : String(strangerWords).split(" ") },
    });
    await stranger.init();
    const strangerAddress = await stranger.getChangeAddress();
    await topup(provider, strangerAddress, "10");
    await topup(provider, strangerAddress, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(strangerAddress),
      (utxos) => utxos.length >= 2,
    );
    const outsider = new CampaignContract({ ...common, wallet: stranger, settings: settings.ref, ttlMs: 10_000 });
    await expect(signAndSubmit(await outsider.veto(proposed.utxo))).rejects.toThrow();
    expect((await fresh(createA.campaignId)).datum.vetoes).toBe(0);

    const veto = await contract.veto(proposed.utxo);
    await waitForTx(provider, await signAndSubmit(veto), address);
    const vetoed = await fresh(createA.campaignId);
    expect(vetoed.datum.phase.kind).toBe("vetoed");
    expect(vetoed.datum.vetoes).toBe(1);

    const publish2 = await contract.publishRoot(vetoed.utxo, root);
    await waitForTx(provider, await signAndSubmit(publish2.built), address);
    const last = await fresh(createA.campaignId);
    expect(last.datum.phase.kind).toBe("proposed");
    await expect(contract.veto(last.utxo)).rejects.toThrow();
    expect((await fresh(createA.campaignId)).datum.vetoes).toBe(1);

    const policyScript = { type: "sig" as const, keyHash: deserializeAddress(address).pubKeyHash };
    const tokenPolicy = resolveNativeScriptHash(policyScript);
    const tokenName = "52455744";
    const minted = await new TxBuilder({ network, provider }).build(
      [mint.native({ script: policyScript, assets: { [tokenName]: 100n } })],
      { payer: wallet },
    );
    await waitForTx(provider, await signAndSubmit(minted), address);
    const tokenLeaves = [
      { index: 0, pkh: holder(5), skh: none, amount: 60n },
      { index: 1, pkh: holder(6), skh: none, amount: 40n },
    ];
    const tokenTree = treeFor(tokenLeaves);
    const createC = await contract.create({ ...terms, budget: 100n, rewardPolicy: tokenPolicy, rewardName: tokenName });
    await waitForTx(provider, await signAndSubmit(createC.built), address);
    const publishC = await contract.publishRoot((await fresh(createC.campaignId)).utxo, {
      root: tokenTree.root,
      totalLeaves: 2,
      totalAmount: 100n,
    });
    await waitForTx(provider, await signAndSubmit(publishC.built), address);

    const smallLeaves = [{ index: 0, pkh: holder(7), skh: none, amount: 1_000_000n }];
    const smallTree = treeFor(smallLeaves);
    const createD = await contract.create({ ...terms, budget: 1_000_000n });
    await waitForTx(provider, await signAndSubmit(createD.built), address);
    const publishD = await contract.publishRoot((await fresh(createD.campaignId)).utxo, {
      root: smallTree.root,
      totalLeaves: 1,
      totalAmount: 1_000_000n,
    });
    await waitForTx(provider, await signAndSubmit(publishD.built), address);

    const proposal = await settings.proposePaused(true);
    await waitForTx(provider, await signAndSubmit(proposal.built), address);
    await waitUntil(provider, proposal.applyAfter);
    await waitForTx(provider, await signAndSubmit(await settings.apply()), address);
    expect((await settings.read()).paused).toBe(true);

    await expect(contract.create(terms)).rejects.toThrow();
    expect((await fresh(createB.campaignId)).datum.phase.kind).toBe("funded");

    const junk = await new TxBuilder({ network, provider }).build(
      [
        output({ address: contract.scripts.address, value: { lovelace: 2_000_000n } }),
        output({
          address: contract.scripts.address,
          value: { lovelace: 2_000_000n },
          datum: { type: "inline", data: mConStr0([createA.campaignId, 0]) },
        }),
      ],
      { payer: wallet },
    );
    const junkHash = await signAndSubmit(junk);
    await waitForTx(provider, junkHash, address);
    const lovelaceOf = (utxo: { output: { amount: { unit: string; quantity: string }[] } }) =>
      BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    const walletLovelace = async () => (await provider.fetchAddressUTxOs(address)).reduce((sum, u) => sum + lovelaceOf(u), 0n);

    const open = await fresh(createA.campaignId);
    if (open.datum.phase.kind !== "proposed") throw new Error("expected a proposed campaign");
    await waitUntil(provider, open.datum.phase.disputeEnd);

    for (const index of [0, 2]) {
      const current = await fresh(createA.campaignId);
      const claim = await contract.claim(current.utxo, leaves[index]!, tree.proofFor(index));
      await waitForTx(provider, await signAndSubmit(claim), address);
      const payee = serializeAddressObj(pubKeyAddress(leaves[index]!.pkh), 0);
      const received = await poll(
        () => provider.fetchAddressUTxOs(payee),
        (utxos) => utxos.length > 0,
      );
      const amounts = received[0]!.output.amount;
      expect(amounts.find((a) => a.unit === "lovelace")?.quantity).toBe(
        leaves[index]!.amount.toString(),
      );
      const receipt = contract.scripts.receiptPolicyId + receiptName(createA.campaignId, index);
      expect(amounts.find((a) => a.unit === receipt)?.quantity).toBe("1");
    }

    const after = await fresh(createA.campaignId);
    await expect(contract.claim(after.utxo, leaves[0]!, tree.proofFor(0))).rejects.toThrow();

    await waitUntil(provider, publishD.disputeEnd);
    const tokenUnit = tokenPolicy + tokenName;
    for (const index of [0, 1]) {
      const current = await fresh(createC.campaignId);
      const claim = await contract.claim(current.utxo, tokenLeaves[index]!, tokenTree.proofFor(index));
      await waitForTx(provider, await signAndSubmit(claim), address);
      const payee = serializeAddressObj(pubKeyAddress(tokenLeaves[index]!.pkh), 0);
      const received = await poll(
        () => provider.fetchAddressUTxOs(payee),
        (utxos) => utxos.length > 0,
      );
      expect(received[0]!.output.amount.find((a) => a.unit === tokenUnit)?.quantity).toBe(tokenLeaves[index]!.amount.toString());
    }
    const drained = await fresh(createC.campaignId);
    expect(drained.utxo.output.amount.some((a) => a.unit === tokenUnit)).toBe(false);

    const smallClaim = await contract.claim((await fresh(createD.campaignId)).utxo, smallLeaves[0]!, smallTree.proofFor(0));
    await waitForTx(provider, await signAndSubmit(smallClaim), address);
    const smallPayee = serializeAddressObj(pubKeyAddress(smallLeaves[0]!.pkh), 0);
    const smallPaid = await poll(
      () => provider.fetchAddressUTxOs(smallPayee),
      (utxos) => utxos.length > 0,
    );
    expect(BigInt(smallPaid[0]!.output.amount.find((a) => a.unit === "lovelace")!.quantity)).toBeGreaterThanOrEqual(1_000_000n);

    await waitUntil(provider, terms.claimDeadline + 2_000);
    await expect(signAndSubmit(await outsider.refund((await fresh(createA.campaignId)).utxo))).rejects.toThrow();
    expect(await contract.fetchCampaign(createA.campaignId)).toBeDefined();

    const leftA = await fresh(createA.campaignId);
    expect(lovelaceOf(leftA.utxo)).toBe(terms.reserve + terms.budget - leaves[0]!.amount - leaves[2]!.amount);
    const untouchedB = await fresh(createB.campaignId);
    expect(lovelaceOf(untouchedB.utxo)).toBe(terms.reserve + terms.budget);
    for (const [campaign, held] of [
      [leftA, lovelaceOf(leftA.utxo)],
      [untouchedB, terms.reserve + terms.budget],
    ] as const) {
      const before = await walletLovelace();
      const refund = await contract.refund(campaign.utxo);
      await waitForTx(provider, await signAndSubmit(refund), address);
      const after = await poll(walletLovelace, (value) => value > before);
      expect(after - before).toBeLessThanOrEqual(held);
      expect(after - before).toBeGreaterThan(held - 2_000_000n);
    }

    for (const id of [createC.campaignId, createD.campaignId]) {
      const refund = await contract.refund((await fresh(id)).utxo);
      await waitForTx(provider, await signAndSubmit(refund), address);
      await poll(
        () => contract.fetchCampaign(id),
        (value) => value === undefined,
      );
    }
    for (const id of [createA.campaignId, createB.campaignId]) {
      expect(await contract.fetchCampaign(id)).toBeUndefined();
    }
    const stuck = await provider.fetchAddressUTxOs(contract.scripts.address);
    expect(stuck.filter((u) => u.input.txHash === junkHash)).toHaveLength(2);
  }, 900_000);
});
