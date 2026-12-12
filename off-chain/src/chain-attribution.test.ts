import { describe, expect, it } from "vitest";
import type { IFetcher } from "@meshsdk/core";
import { serializeAddressObj, pubKeyAddress } from "@meshsdk/core";

import { attribute } from "./attribution.js";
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
): IFetcher {
  return {
    get: async (path: string) => {
      if (path.startsWith(`assets/${UNIT}/history`)) return path.includes("page=1") ? history : [];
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
