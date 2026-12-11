import { describe, expect, it } from "vitest";
import { findWallet, forgetWallet, recalledWallet, rememberWallet } from "./session.js";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("wallet memory", () => {
  it("remembers and forgets the wallet", () => {
    const storage = memory();
    expect(recalledWallet(storage)).toBeNull();
    rememberWallet(storage, "eternl");
    expect(recalledWallet(storage)).toBe("eternl");
    forgetWallet(storage);
    expect(recalledWallet(storage)).toBeNull();
  });

  it("does not fail when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => rememberWallet(blocked, "lace")).not.toThrow();
    expect(recalledWallet(blocked)).toBeNull();
    expect(() => forgetWallet(blocked)).not.toThrow();
  });
});

describe("findWallet", () => {
  const eternl = { id: "eternl", name: "Eternl", icon: "" };

  it("waits for a wallet that the extension injects late", async () => {
    let calls = 0;
    const list = async () => (++calls < 3 ? [] : [eternl]);
    expect(await findWallet("eternl", list, { attempts: 5, delayMs: 1 })).toEqual(eternl);
    expect(calls).toBe(3);
  });

  it("gives up when the wallet never appears", async () => {
    expect(await findWallet("lace", async () => [eternl], { attempts: 2, delayMs: 1 })).toBeNull();
  });
});
