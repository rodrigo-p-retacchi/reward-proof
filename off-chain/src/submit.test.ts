import { describe, expect, it } from "vitest";

import { failureText, isOnChain, isPermanentFailure, submitOnce } from "./submit.js";

const HASH = "ab".repeat(32);

function setup(options: { landAfterLookups?: number; failures?: number; error?: string; lookupThrows?: boolean }) {
  const state = { submits: 0, lookups: 0, slept: 0 };
  const built = {
    txHash: HASH,
    async submit() {
      state.submits += 1;
      if (state.submits <= (options.failures ?? 0)) throw new Error(options.error ?? "fetch failed: socket hang up");
    },
  };
  const lookup = {
    async fetchUTxOs() {
      state.lookups += 1;
      if (options.lookupThrows) throw new Error("404");
      const after = options.landAfterLookups;
      return after !== undefined && state.lookups > after ? [{}] : [];
    },
  };
  const sleep = async (ms: number) => {
    state.slept += ms;
  };
  return { state, built, lookup, sleep };
}

describe("submitOnce", () => {
  it("submits once when nothing goes wrong", async () => {
    const { state, built, lookup, sleep } = setup({});
    expect(await submitOnce(built, lookup, { sleep })).toBe(HASH);
    expect(state.submits).toBe(1);
    expect(state.slept).toBe(0);
  });

  it("does not submit when the transaction is already on chain", async () => {
    const { state, built, lookup, sleep } = setup({ landAfterLookups: 0 });
    expect(await submitOnce(built, lookup, { sleep })).toBe(HASH);
    expect(state.submits).toBe(0);
  });

  it("waits for a transaction that lands in a later block instead of sending it again", async () => {
    const { state, built, lookup, sleep } = setup({ failures: 1, landAfterLookups: 6 });
    expect(await submitOnce(built, lookup, { sleep, confirmMs: 60_000, pollMs: 3_000 })).toBe(HASH);
    expect(state.submits).toBe(1);
    expect(state.slept).toBe(18_000);
  });

  it("sends again only after the confirmation window passes without the transaction", async () => {
    const { state, built, lookup, sleep } = setup({ failures: 1 });
    expect(await submitOnce(built, lookup, { sleep, confirmMs: 9_000, pollMs: 3_000 })).toBe(HASH);
    expect(state.submits).toBe(2);
    expect(state.slept).toBe(9_000);
  });

  it("does not retry a failure that a new attempt cannot fix", async () => {
    const { state, built, lookup, sleep } = setup({ failures: 99, error: "ConwayUtxowFailure (PlutusFailure ...)" });
    await expect(submitOnce(built, lookup, { sleep })).rejects.toThrow(HASH);
    expect(state.submits).toBe(1);
    expect(state.slept).toBe(0);
  });

  it("gives up after every attempt with the hash in the message", async () => {
    const { state, built, lookup, sleep } = setup({ failures: 99 });
    await expect(submitOnce(built, lookup, { attempts: 3, sleep, confirmMs: 6_000, pollMs: 3_000 })).rejects.toThrow(HASH);
    expect(state.submits).toBe(3);
  });

  it("treats a failing lookup as not on chain", async () => {
    expect(await isOnChain(setup({ lookupThrows: true }).lookup, HASH)).toBe(false);
  });

  it("tells permanent ledger failures from network errors", () => {
    expect(isPermanentFailure(new Error("ScriptFailure"))).toBe(true);
    expect(isPermanentFailure("OutsideValidityIntervalUTxO")).toBe(true);
    expect(isPermanentFailure(new Error("BadInputsUTxO"))).toBe(false);
    expect(isPermanentFailure(new Error("fetch failed"))).toBe(false);
  });
});

describe("failureText", () => {
  it("keeps the ledger reason from the cause of a wrapped refusal", () => {
    const ledger = new Error('{"status_code":400,"message":"ConwayUtxowFailure (MissingVKeyWitnessesUTXOW ...)"}');
    const wrapped = new Error("the ledger refused the transaction", { cause: ledger });
    const text = failureText(wrapped);
    expect(text).toContain("the ledger refused the transaction");
    expect(text).toContain("MissingVKeyWitnessesUTXOW");
    expect(isPermanentFailure(wrapped)).toBe(true);
  });

  it("reads the info field of a wallet error object", () => {
    expect(failureText({ code: -2, info: "ValueNotConservedUTxO" })).toContain("ValueNotConservedUTxO");
  });

  it("puts the cause in the final message when every attempt is refused", async () => {
    const built = {
      txHash: HASH,
      async submit() {
        throw new Error("refused", { cause: new Error("OutputTooSmallUTxO") });
      },
    };
    await expect(submitOnce(built, { async fetchUTxOs() { return []; } }, { sleep: async () => {} })).rejects.toThrow(/OutputTooSmallUTxO/);
  });
});
