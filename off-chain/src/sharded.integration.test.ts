import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  deserializeAddress,
  MeshWallet,
  pubKeyAddress,
  serializeAddressObj,
  YaciProvider,
  type BuiltTx,
  type UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { receiptName, treeFor, type RewardLeaf } from "./campaign.js";
import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { isQuorumRegistered, quorumScript, registerQuorum } from "./quorum.js";
import { chainTime, launchSettings, ProtocolSettings } from "./settings.js";
import {
  DEFAULT_DISPUTE_BOND,
  DEFAULT_MAX_DISPUTES,
  ShardedCampaignContract,
  shardClaimable,
  shardForLeaf,
} from "./sharded.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 60, ms = 1000): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for devnet state");
}

async function measureAndSubmit(
  label: string,
  provider: YaciProvider,
  built: BuiltTx,
  signers?: MeshWallet[],
): Promise<{ txHash: string; bytes: number; mem: number; cpu: number; fee: bigint }> {
  await built.sign(signers ? { signers, partial: false } : undefined);
  const rawHex = built.signedTx ?? built.tx;
  const bytes = rawHex.length / 2;
  const mem = Number(built.exUnits?.mem ?? 0);
  const cpu = Number(built.exUnits?.steps ?? 0);
  const fee = BigInt(built.fee ?? 0n);
  try {
    await built.submit();
  } catch (error: unknown) {
    const e = error as { code?: string; details?: unknown; cause?: unknown; message?: string };
    console.error(`[SUBMIT ERROR] ${label}:`, e?.code, e?.message, JSON.stringify(e?.details ?? null), String(e?.cause ?? ""));
    throw error;
  }
  console.log(
    `[MEASURE] ${label}: bytes=${bytes}, mem=${mem.toLocaleString("en-US")}, cpu=${cpu.toLocaleString("en-US")}, fee=${fee} lovelace, tx=${built.txHash}`,
  );
  return { txHash: built.txHash, bytes, mem, cpu, fee };
}

async function makeWallet(provider: YaciProvider): Promise<{ wallet: MeshWallet; address: string; pkh: string }> {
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
  const pkh = deserializeAddress(address).pubKeyHash;
  return { wallet, address, pkh };
}

(canRun ? describe : describe.skip)("Sharded campaign & holder disputes on a Yaci devnet", () => {
  it("runs 16-shard create, quorum publish, veto, holder disputes (uphold & reject), multi-shard claims, and withdraw-zero batch refund", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const sponsor = await makeWallet(provider);
    const signer2 = await makeWallet(provider);
    const signer3 = await makeWallet(provider);
    const holder = await makeWallet(provider);

    await topup(provider, sponsor.address, "10000");
    await topup(provider, sponsor.address, "10000");
    await topup(provider, holder.address, "100");
    await poll(() => provider.fetchAddressUTxOs(sponsor.address), (u) => u.length >= 2);
    await poll(() => provider.fetchAddressUTxOs(holder.address), (u) => u.length >= 1);

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: [],
      },
      provider,
    );

    const common = { provider, network, wallet: sponsor.wallet };
    const launched = await launchSettings({ ...common, applyDelay: 0 });
    await launched.built.sign();
    await launched.built.submit();
    await waitForTx(provider, launched.built.txHash, sponsor.address);
    const settings = new ProtocolSettings({ ...common, deployment: launched.deployment });

    const quorum = quorumScript({ signers: [sponsor.pkh, signer2.pkh, signer3.pkh], threshold: 2 }, network);
    const regQ = await registerQuorum({ provider, network, wallet: sponsor.wallet }, quorum);
    await regQ.sign();
    await regQ.submit();
    await waitForTx(provider, regQ.txHash, sponsor.address);

    const contract = new ShardedCampaignContract({
      provider,
      network,
      wallet: sponsor.wallet,
      settings: settings.ref,
      ttlMs: 20_000,
    });
    const holderContract = new ShardedCampaignContract({
      provider,
      network,
      wallet: holder.wallet,
      settings: settings.ref,
      ttlMs: 20_000,
    });

    const regCoord = await contract.registerCoordinator();
    await regCoord.sign();
    await regCoord.submit();
    await waitForTx(provider, regCoord.txHash, sponsor.address);

    const holderSkh = deserializeAddress(holder.address).stakeCredentialHash || "00".repeat(28);
    const leaves: RewardLeaf[] = Array.from({ length: 16 }, (_, i) => ({
      index: i,
      pkh: i === 0 ? holder.pkh : `${(i + 10).toString(16).padStart(2, "0")}`.repeat(28),
      skh: i === 0 ? holderSkh : "00".repeat(28),
      amount: 5_000_000n,
    }));
    const totalBudget = leaves.reduce((s, l) => s + l.amount, 0n);
    const tree = treeFor(leaves);

    const now = await chainTime(provider);
    const disputeWindow = 20_000;
    const minClaimWindow = 15_000;
    const claimDeadline = now + 180_000;

    const created = await contract.create({
      budget: totalBudget,
      shardCount: 16,
      leaves,
      disputeWindow,
      minClaimWindow,
      claimDeadline,
      maxVetoes: 2,
      disputeBond: DEFAULT_DISPUTE_BOND,
      maxDisputes: DEFAULT_MAX_DISPUTES,
      operator: quorum.credential,
    });
    const mCreate = await measureAndSubmit("create (16 shards)", provider, created.built);
    await waitForTx(provider, mCreate.txHash, sponsor.address);

    const fresh = async () =>
      poll(
        () => contract.fetchCampaign(created.campaignId),
        (f) => f !== undefined && f.shards.length === 16,
      );

    let live = (await fresh())!;
    expect(live.shards).toHaveLength(16);
    const summed = live.shards.reduce((s, sh) => s + shardClaimable(live.config.state, sh.state, sh.utxo), 0n);
    expect(summed).toBe(totalBudget);

    const approval = { quorum, approvers: [sponsor.pkh, signer2.pkh] };

    // 1. Publish root (2-of-3 quorum, Config only)
    const pub1 = await contract.publishRoot(
      live.config.utxo,
      { root: tree.root, totalLeaves: leaves.length, totalAmount: totalBudget },
      approval,
    );
    const mPub = await measureAndSubmit("publishRoot (2-of-3 quorum)", provider, pub1.built, [sponsor.wallet, signer2.wallet]);
    await waitForTx(provider, mPub.txHash, sponsor.address);

    // 2. Sponsor veto (Config only)
    live = (await fresh())!;
    const vetoTx = await contract.veto(live.config.utxo);
    const mVeto = await measureAndSubmit("veto (Config only)", provider, vetoTx);
    await waitForTx(provider, mVeto.txHash, sponsor.address);

    // 3. Republish root
    live = (await fresh())!;
    const pub2 = await contract.publishRoot(
      live.config.utxo,
      { root: tree.root, totalLeaves: leaves.length, totalAmount: totalBudget },
      approval,
    );
    await measureAndSubmit("republishRoot", provider, pub2.built, [sponsor.wallet, signer2.wallet]);
    await waitForTx(provider, pub2.built.txHash, sponsor.address);

    // 4. Holder opens dispute (5 ADA bond)
    live = (await fresh())!;
    const reasonHash = "ab".repeat(32);
    const openDisp = await holderContract.openDispute(live.config.utxo, leaves[0]!, tree.proofFor(0), reasonHash);
    const mOpenDisp = await measureAndSubmit("openDispute (5 ADA bond)", provider, openDisp);
    await waitForTx(provider, mOpenDisp.txHash, holder.address);

    live = (await fresh())!;
    expect(live.config.state.disputes).toHaveLength(1);

    // Verify claim is rejected while dispute is open
    const shard0ForBlocked = live.shards.find((s) => s.state.shardIndex === 0)!;
    await expect(
      contract.claim(live.config.utxo, shard0ForBlocked.utxo, leaves[0]!, tree.proofFor(0)),
    ).rejects.toThrow(/dispute/i);

    // 5. Quorum upholds dispute (bond returned to holder, phase becomes Vetoed)
    const upholdTx = await contract.resolveDispute(live.config.utxo, 0, true, approval);
    const mUphold = await measureAndSubmit("resolveDispute (uphold)", provider, upholdTx, [sponsor.wallet, signer2.wallet]);
    await waitForTx(provider, mUphold.txHash, sponsor.address);

    live = (await fresh())!;
    expect(live.config.state.disputes).toHaveLength(0);
    expect(live.config.state.phase.kind).toBe("vetoed");

    // 6. Republish root again, open 2nd dispute, and REJECT it (bond stays in Config budget)
    const pub3 = await contract.publishRoot(
      live.config.utxo,
      { root: tree.root, totalLeaves: leaves.length, totalAmount: totalBudget },
      approval,
    );
    await measureAndSubmit("republishRoot #2", provider, pub3.built, [sponsor.wallet, signer2.wallet]);
    await waitForTx(provider, pub3.built.txHash, sponsor.address);

    live = (await fresh())!;
    const openDisp2 = await holderContract.openDispute(live.config.utxo, leaves[0]!, tree.proofFor(0), "cd".repeat(32));
    await measureAndSubmit("openDispute #2", provider, openDisp2);
    await waitForTx(provider, openDisp2.txHash, holder.address);

    live = (await fresh())!;
    const rejectTx = await contract.resolveDispute(live.config.utxo, 0, false, approval);
    const mReject = await measureAndSubmit("resolveDispute (reject)", provider, rejectTx, [sponsor.wallet, signer2.wallet]);
    await waitForTx(provider, mReject.txHash, sponsor.address);

    live = (await fresh())!;
    expect(live.config.state.disputes).toHaveLength(0);
    expect(live.config.state.phase.kind).toBe("proposed");
    const configLov = BigInt(live.config.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    expect(configLov).toBe(live.config.state.configReserve + DEFAULT_DISPUTE_BOND);

    // 7. Wait until disputeEnd and claim independently from shard 0 and shard 1
    await waitUntil(provider, pub3.disputeEnd + 1_000);
    live = (await fresh())!;

    for (const leafIdx of [0, 1]) {
      const leaf = leaves[leafIdx]!;
      const owner = live.shards.find((s) => leaf.index >= s.state.leafStart && leaf.index < s.state.leafEnd)!;
      expect(shardForLeaf(live.shards.map((s) => s.state), leaf.index)?.shardIndex).toBe(owner.state.shardIndex);
      const claimBuilt = await contract.claim(live.config.utxo, owner.utxo, leaf, tree.proofFor(leaf.index));
      const mClaim = await measureAndSubmit(`claim (shard #${owner.state.shardIndex}, leaf ${leaf.index})`, provider, claimBuilt);
      await waitForTx(provider, mClaim.txHash, sponsor.address);
      const payee = serializeAddressObj(
        pubKeyAddress(leaf.pkh, leaf.skh === "00".repeat(28) ? undefined : leaf.skh),
        0,
      );
      const received = await poll(
        () => provider.fetchAddressUTxOs(payee),
        (utxos) =>
          utxos.some((u) =>
            u.output.amount.some(
              (a) => a.unit === contract.scripts.receiptPolicyId + receiptName(created.campaignId, leaf.index),
            ),
          ),
      );
      expect(received.length).toBeGreaterThan(0);
    }

    // Verify double-claim on shard 0 is rejected
    live = (await fresh())!;
    const shard0After = live.shards.find((s) => s.state.shardIndex === 0)!;
    await expect(contract.claim(live.config.utxo, shard0After.utxo, leaves[0]!, tree.proofFor(0))).rejects.toThrow(
      /already claimed/i,
    );

    // 8. Withdraw-zero batch refund: measure largest batch that fits within ExUnits & tx size!
    await waitUntil(provider, claimDeadline + 2_000);

    let maxBatchSucceeded = 0;
    let remaining: UTxO[] = (await fresh())!.shards.map((s) => s.utxo);
    let currentConfig = (await fresh())!.config.utxo;

    // Probe max batch size on live shards (16 -> 12 -> 10 -> 8 -> 6 -> 4)
    for (const candidate of [16, 12, 10, 8, 6, 4]) {
      const slice = remaining.slice(0, Math.min(candidate, remaining.length));
      const includeConfig = slice.length === remaining.length;
      try {
        const built = await contract.refundBatch(currentConfig, slice, includeConfig);
        const mRef = await measureAndSubmit(
          `refundBatch (${slice.length} shards${includeConfig ? " + config" : ""})`,
          provider,
          built,
        );
        await waitForTx(provider, mRef.txHash, sponsor.address);
        maxBatchSucceeded = slice.length;
        remaining = remaining.slice(slice.length);
        break;
      } catch (err) {
        console.log(`[MEASURE] refundBatch (${slice.length} shards) exceeded budget/size: ${String(err).slice(0, 140)}`);
      }
    }
    expect(maxBatchSucceeded).toBeGreaterThanOrEqual(4);
    console.log(`[MEASURE] MAX_SAFE_REFUND_BATCH=${maxBatchSucceeded}`);

    // Refund any remaining shards + Config in batches of maxBatchSucceeded
    while (remaining.length > 0) {
      const cur = (await contract.fetchCampaign(created.campaignId))!;
      currentConfig = cur.config.utxo;
      const slice = cur.shards.slice(0, maxBatchSucceeded).map((s) => s.utxo);
      const includeConfig = slice.length === cur.shards.length;
      const built = await contract.refundBatch(currentConfig, slice, includeConfig);
      const mRef = await measureAndSubmit(
        `refundBatch remainder (${slice.length} shards${includeConfig ? " + config" : ""})`,
        provider,
        built,
      );
      await waitForTx(provider, mRef.txHash, sponsor.address);
      remaining = cur.shards.slice(slice.length).map((s) => s.utxo);
    }

    const closed = await poll(
      () => contract.fetchCampaign(created.campaignId),
      (v) => v === undefined,
    );
    expect(closed).toBeUndefined();
  }, 900_000);
});
