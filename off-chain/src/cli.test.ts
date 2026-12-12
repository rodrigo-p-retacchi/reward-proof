import type { MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import type { CampaignDatum, RewardLeaf } from "./campaign.js";
import { runClaim, runCreate, runPublish, runRefund, runVeto, type SignableTx } from "./cli.js";

const HASH = "cd".repeat(32);
const PKH_A = "aa".repeat(28);
const PKH_B = "bb".repeat(28);
const SKH = "00".repeat(28);

const LEAVES: RewardLeaf[] = [
  { index: 0, pkh: PKH_A, skh: SKH, amount: 70_000_000n },
  { index: 1, pkh: PKH_B, skh: SKH, amount: 30_000_000n },
];

const DATUM: CampaignDatum = {
  campaignId: HASH,
  sponsor: { kind: "key", hash: PKH_A },
  operator: { kind: "key", hash: PKH_A },
  rewardPolicy: "",
  rewardName: "",
  reserve: 12_000_000n,
  disputeWindow: 360_000,
  minClaimWindow: 3_600_000,
  claimDeadline: 1_800_000_000_000,
  maxVetoes: 2,
  vetoes: 0,
  phase: { kind: "funded" },
  claimed: "",
};

function fakeTx(txHash = HASH) {
  const signCalls: ({ signers: MeshWallet[] } | undefined)[] = [];
  const events: string[] = [];
  const tx: SignableTx = {
    txHash,
    async sign(options) {
      signCalls.push(options);
      events.push("sign");
    },
    async submit() {
      events.push("submit");
    },
  };
  const send = async (built: SignableTx) => {
    events.push("send");
    return built.txHash;
  };
  return { tx, signCalls, events, send };
}

describe("cli commands", () => {
  it("create signs once before sending", async () => {
    const { tx, signCalls, events, send } = fakeTx();
    const res = await runCreate({
      contract: {
        async create() {
          return { built: tx, campaignId: HASH };
        },
      },
      now: 1_000_000,
      devnet: false,
      budget: 100_000_000n,
      disputeSec: 360,
      durationSec: 604_800,
      maxVetoes: 2,
      send,
    });
    expect(res).toEqual({ campaignId: HASH, txHash: HASH });
    expect(signCalls).toEqual([undefined]);
    expect(events).toEqual(["sign", "send"]);
  });

  it("publish passes quorum signers intact and never signs twice", async () => {
    const { tx, signCalls, events, send } = fakeTx();
    const signer1 = { id: "s1" } as unknown as MeshWallet;
    const signer2 = { id: "s2" } as unknown as MeshWallet;
    const res = await runPublish({
      contract: {
        async publishRoot() {
          return { built: tx, disputeEnd: 2_000_000 };
        },
      },
      utxo: {},
      leaves: LEAVES,
      signers: [signer1, signer2],
      send,
    });
    expect(res.txHash).toBe(HASH);
    expect(res.disputeEnd).toBe(2_000_000);
    expect(signCalls).toHaveLength(1);
    expect(signCalls[0]?.signers).toEqual([signer1, signer2]);
    expect(events).toEqual(["sign", "send"]);
  });

  it("veto signs once before sending", async () => {
    const { tx, signCalls, events, send } = fakeTx();
    const txHash = await runVeto({
      contract: {
        async veto() {
          return tx;
        },
      },
      utxo: {},
      send,
    });
    expect(txHash).toBe(HASH);
    expect(signCalls).toEqual([undefined]);
    expect(events).toEqual(["sign", "send"]);
  });

  it("claim waits for the claim window, reloads the utxo, and signs once", async () => {
    const { tx, signCalls, events, send } = fakeTx();
    const freshUtxo = { refreshed: true };
    let claimedWith: unknown;
    const res = await runClaim({
      contract: {
        claimFrom: () => 5_000_000,
        async claim(utxo) {
          claimedWith = utxo;
          return tx;
        },
      },
      datum: DATUM,
      now: 4_000_000,
      leaves: LEAVES,
      index: 1,
      waitUntil: async (target) => {
        events.push(`wait:${target}`);
      },
      reloadUtxo: async () => freshUtxo,
      send,
    });
    expect(res.txHash).toBe(HASH);
    expect(res.leaf).toEqual(LEAVES[1]);
    expect(claimedWith).toBe(freshUtxo);
    expect(signCalls).toEqual([undefined]);
    expect(events).toEqual(["wait:5000000", "sign", "send"]);
  });

  it("refund waits past the claim deadline, reloads the utxo, and signs once", async () => {
    const { tx, signCalls, events, send } = fakeTx();
    const freshUtxo = { refreshed: true };
    let refundedWith: unknown;
    const txHash = await runRefund({
      contract: {
        async refund(utxo) {
          refundedWith = utxo;
          return tx;
        },
      },
      datum: DATUM,
      waitUntil: async (target) => {
        events.push(`wait:${target}`);
      },
      reloadUtxo: async () => freshUtxo,
      send,
    });
    expect(txHash).toBe(HASH);
    expect(refundedWith).toBe(freshUtxo);
    expect(signCalls).toEqual([undefined]);
    expect(events).toEqual([`wait:${DATUM.claimDeadline + 1000}`, "sign", "send"]);
  });
});
