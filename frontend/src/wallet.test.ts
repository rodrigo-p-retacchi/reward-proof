import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { addressKeys, walletIcon } from "./wallet.js";

describe("walletIcon", () => {
  it("keeps a base64 image and drops anything else", () => {
    expect(walletIcon("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(walletIcon("data:image/svg+xml;base64,PHN2Zz4=")).toBe("data:image/svg+xml;base64,PHN2Zz4=");
    expect(walletIcon("https://evil.example/pixel.png")).toBe("");
    expect(walletIcon("javascript:alert(1)")).toBe("");
    expect(walletIcon("data:text/html;base64,PHNjcmlwdD4=")).toBe("");
  });
});

describe("addressKeys", () => {
  it("returns the payment key and the stake key of an address", () => {
    const withStake = serializeAddressObj(pubKeyAddress("10".repeat(28), "57".repeat(28)), 0);
    const withoutStake = serializeAddressObj(pubKeyAddress("10".repeat(28)), 0);
    expect(addressKeys(withStake)).toEqual({ pkh: "10".repeat(28), skh: "57".repeat(28) });
    expect(addressKeys(withoutStake)).toEqual({ pkh: "10".repeat(28), skh: "00".repeat(28) });
    expect(addressKeys("not an address")).toBeNull();
  });
});
