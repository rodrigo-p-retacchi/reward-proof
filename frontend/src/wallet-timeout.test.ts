import { describe, expect, it } from "vitest";

import { answering } from "./client.chain.js";

describe("wallet calls that never answer", () => {
  const silent = () => new Promise<never>(() => {});
  const wallet = {
    getUtxos: silent,
    signTx: async (tx: string) => `signed ${tx}`,
    name: "Lace",
  };

  it("fail a read with a message that says what to do", async () => {
    await expect(answering(wallet, "Lace", 20).getUtxos()).rejects.toThrow(
      "Lace did not answer. Open Lace, unlock it, check it is on preprod, and try again.",
    );
  });

  it("leave signing without a limit and keep other fields", async () => {
    const wrapped = answering({ ...wallet, signTx: (tx: string) => new Promise<string>((r) => setTimeout(() => r(`signed ${tx}`), 60)) }, "Lace", 20);
    await expect(wrapped.signTx("abc")).resolves.toBe("signed abc");
    expect(wrapped.name).toBe("Lace");
  });
});
