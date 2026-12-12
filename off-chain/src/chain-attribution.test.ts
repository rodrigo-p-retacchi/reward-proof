import { describe, expect, it } from "vitest";
import type { IFetcher } from "@meshsdk/core";
import { pubKeyAddress, scriptAddress, serializeAddressObj } from "@meshsdk/core";

import { attribute, attributeBreakdown } from "./attribution.js";
import { fetchLpEvents } from "./chain-attribution.js";

const UNIT = "aa".repeat(28) + "4c50";
const addr = (n: number) => serializeAddressObj(pubKeyAddress(n.toString(16).padStart(2, "0").repeat(28)), 0);
const io = (address: string, qty: number) => ({
  address,
  amount: [{ unit: "lovelace", quantity: "2000000" }, ...(qty > 0 ? [{ unit: UNIT, quantity: String(qty) }] : [])],
});

function fakeFetcher(
  history: { tx_hash: string; action: string; amount: string }[],
  txs: Record<string, { slot: number; inputs: ReturnType<typeof io>[]; outputs: ReturnType<typeof io>[] }>,
  assetTxs?: { tx_hash: string }[],
): IFetcher {
  const allTxs = assetTxs ?? Object.keys(txs).map((tx_hash) => ({ tx_hash }));
  return {
    get: async (path: string) => {
      if (path.startsWith(`assets/${UNIT}/history`)) return path.includes("page=1") ? history : [];
      if (path.startsWith(`assets/${UNIT}/transactions`)) {
        const page = Number(/page=(\d+)/.exec(path)?.[1] ?? "1");
        return allTxs.slice((page - 1) * 100, page * 100);
      }
      const [, hash, rest] = path.split("/");
      const tx = txs[hash!]!;
      return rest === "utxos" ? { inputs: tx.inputs, outputs: tx.outputs } : { slot: tx.slot };
    },
  } as unknown as IFetcher;
}

describe("fetchLpEvents", () => {
  const history = [
    { tx_hash: "m1", action: "minted", amount: "1000" },
    { tx_hash: "b1", action: "burned", amount: "-100" },
  ];
  const txs = {
    m1: { slot: 10, inputs: [io(addr(9), 0)], outputs: [io(addr(1), 600), io(addr(2), 400)] },
    b1: { slot: 30, inputs: [io(addr(2), 400)], outputs: [io(addr(2), 300)] },
  };

  it("reads mints and burns with the holder identities", async () => {
    const events = await fetchLpEvents(fakeFetcher(history, txs), UNIT);
    expect(events.map((e) => [e.txHash, e.slot, e.mints.map((m) => m.qty), e.burns.map((b) => b.qty)])).toEqual([
      ["m1", 10, [600n, 400n], []],
      ["b1", 30, [], [100n]],
    ]);
  });

  it("feeds attribution so a burn lowers the share", async () => {
    const events = await fetchLpEvents(fakeFetcher(history, txs), UNIT);
    const leaves = attribute(events, { budget: 900n, fromSlot: 0, toSlot: 100 });
    expect(leaves.map((l) => l.amount).sort()).toEqual([300n, 600n]);
  });

  it("rejects a mint that also moves other tokens", async () => {
    const bad = { ...txs, m1: { ...txs.m1, outputs: [io(addr(1), 700), io(addr(2), 400)] } };
    await expect(fetchLpEvents(fakeFetcher(history, bad), UNIT)).rejects.toThrow(/unsupported/);
  });

  it("deducts outgoing transfers without crediting the buyer", async () => {
    const withTransfer = {
      ...txs,
      t1: { slot: 20, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 450), io(addr(3), 150)] },
    };
    const events = await fetchLpEvents(fakeFetcher(history, withTransfer), UNIT);
    const leaves = attribute(events, { budget: 750n, fromSlot: 0, toSlot: 100 });
    expect(leaves).toEqual([
      { index: 0, pkh: "01".repeat(28), skh: "00".repeat(28), amount: 450n },
      { index: 1, pkh: "02".repeat(28), skh: "00".repeat(28), amount: 300n },
    ]);
    const buyer = attributeBreakdown(events, { budget: 750n, fromSlot: 0, toSlot: 100 }).find(
      (r) => r.pkh === "03".repeat(28),
    );
    expect(buyer).toMatchObject({ minted: 0n, transferredIn: 150n, net: 0n, amount: 0n, eligible: false });
  });

  it("blocks a mint-transfer-burn attack", async () => {
    const attackHistory = [
      { tx_hash: "m1", action: "minted", amount: "1100" },
      { tx_hash: "b1", action: "burned", amount: "-1000" },
    ];
    const attackTxs = {
      m1: { slot: 10, inputs: [io(addr(9), 0)], outputs: [io(addr(1), 100), io(addr(2), 1000)] },
      t1: { slot: 20, inputs: [io(addr(2), 1000)], outputs: [io(addr(3), 1000)] },
      b1: { slot: 30, inputs: [io(addr(3), 1000)], outputs: [] },
    };
    const events = await fetchLpEvents(fakeFetcher(attackHistory, attackTxs), UNIT);
    const leaves = attribute(events, { budget: 500n, fromSlot: 0, toSlot: 100 });
    expect(leaves).toEqual([{ index: 0, pkh: "01".repeat(28), skh: "00".repeat(28), amount: 500n }]);
  });

  it("does not penalize self-transfers", async () => {
    const selfTx = {
      ...txs,
      t1: { slot: 20, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 200), io(addr(1), 400)] },
    };
    const events = await fetchLpEvents(fakeFetcher(history, selfTx), UNIT);
    expect(events.map((e) => e.txHash)).toEqual(["m1", "b1"]);
    const leaves = attribute(events, { budget: 900n, fromSlot: 0, toSlot: 100 });
    expect(leaves.map((l) => l.amount)).toEqual([600n, 300n]);
  });

  it("deducts a transfer sent to a script address without throwing", async () => {
    const vault = serializeAddressObj(scriptAddress("ff".repeat(28)), 0);
    const toScript = {
      ...txs,
      t1: { slot: 20, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 300), io(vault, 300)] },
    };
    const events = await fetchLpEvents(fakeFetcher(history, toScript), UNIT);
    const leaves = attribute(events, { budget: 600n, fromSlot: 0, toSlot: 100 });
    expect(leaves.map((l) => l.amount)).toEqual([300n, 300n]);
  });

  it("can ignore transfers when includeTransfers is false", async () => {
    const withTransfer = {
      ...txs,
      t1: { slot: 20, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 450), io(addr(3), 150)] },
    };
    const events = await fetchLpEvents(fakeFetcher(history, withTransfer), UNIT, { includeTransfers: false });
    expect(events.map((e) => e.txHash)).toEqual(["m1", "b1"]);
    const leaves = attribute(events, { budget: 900n, fromSlot: 0, toSlot: 100 });
    expect(leaves.map((l) => l.amount)).toEqual([600n, 300n]);
  });

  it("paginates asset transactions beyond 100 rows", async () => {
    const manyTxs: Record<string, { slot: number; inputs: ReturnType<typeof io>[]; outputs: ReturnType<typeof io>[] }> = {
      m1: { slot: 1, inputs: [io(addr(9), 0)], outputs: [io(addr(1), 200), io(addr(2), 100)] },
    };
    const rows: { tx_hash: string }[] = [{ tx_hash: "m1" }];
    for (let i = 1; i <= 105; i++) {
      const hash = `t${i}`;
      rows.push({ tx_hash: hash });
      manyTxs[hash] = { slot: i + 1, inputs: [io(addr(1), 1)], outputs: [io(addr(3), 1)] };
    }
    const events = await fetchLpEvents(
      fakeFetcher([{ tx_hash: "m1", action: "minted", amount: "300" }], manyTxs, rows),
      UNIT,
    );
    const leaves = attribute(events, { budget: 195n, fromSlot: 0, toSlot: 200 });
    expect(leaves).toEqual([
      { index: 0, pkh: "01".repeat(28), skh: "00".repeat(28), amount: 95n },
      { index: 1, pkh: "02".repeat(28), skh: "00".repeat(28), amount: 100n },
    ]);
  });

  it("stops scanning once transactions pass toSlot", async () => {
    const requested: string[] = [];
    const base = fakeFetcher(
      [{ tx_hash: "m1", action: "minted", amount: "1000" }],
      {
        m1: { slot: 10, inputs: [io(addr(9), 0)], outputs: [io(addr(1), 600), io(addr(2), 400)] },
        later: { slot: 500, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 600)] },
        muchLater: { slot: 600, inputs: [io(addr(1), 600)], outputs: [io(addr(1), 600)] },
      },
      [{ tx_hash: "m1" }, { tx_hash: "later" }, { tx_hash: "muchLater" }],
    );
    const spy = {
      get: async (path: string) => {
        requested.push(path);
        return base.get(path);
      },
    } as unknown as IFetcher;
    const events = await fetchLpEvents(spy, UNIT, { fromSlot: 0, toSlot: 100 });
    expect(events.map((e) => e.txHash)).toEqual(["m1"]);
    expect(requested.includes("txs/later/utxos")).toBe(false);
    expect(requested.includes("txs/muchLater/utxos")).toBe(false);
  });
});

describe("identityOf", () => {
  it("refuses a holder whose stake credential is a script", async () => {
    const { pubKeyAddress, serializeAddressObj } = await import("@meshsdk/core");
    const { identityOf } = await import("./chain-attribution.js");
    const keyStake = serializeAddressObj(pubKeyAddress("10".repeat(28), "57".repeat(28)), 0);
    const scriptStake = serializeAddressObj(pubKeyAddress("10".repeat(28), "57".repeat(28), true), 0);
    expect(identityOf(keyStake)).toEqual({ pkh: "10".repeat(28), skh: "57".repeat(28) });
    expect(() => identityOf(scriptStake)).toThrow("script stake credential");
  });
});
