import { describe, expect, it } from "vitest";
import { requiredSignersFromTxCbor, witnessSignersFromTxCbor } from "./tx-signers.js";

const SIGNER_1 = "a24cdb1b05a9da1d68456287adeec933316a853928212334899bfa44";
const SIGNER_2 = "136ef10b19192c0499a3e507309a54f236ceefd12ee3a491e5161964";

function encodeMinimalTx(signers: string[], conwaySet = true): string {
  const list = signers.map((h) => `581c${h}`).join("");
  const arrayHead = (0x80 + signers.length).toString(16).padStart(2, "0");
  const entry14 = `0e${conwaySet ? "d90102" : ""}${arrayHead}${list}`;
  return `84a1${entry14}a0f5f6`;
}

describe("requiredSignersFromTxCbor", () => {
  it("extracts Conway tagged required signers from tx body key 14", () => {
    expect(requiredSignersFromTxCbor(encodeMinimalTx([SIGNER_1, SIGNER_2], true))).toEqual([SIGNER_1, SIGNER_2]);
  });

  it("extracts untagged required signers array", () => {
    expect(requiredSignersFromTxCbor(encodeMinimalTx([SIGNER_1], false))).toEqual([SIGNER_1]);
  });

  it("returns empty array when key 14 is absent or CBOR is malformed", () => {
    expect(requiredSignersFromTxCbor("84a0a0f5f6")).toEqual([]);
    expect(requiredSignersFromTxCbor("not-hex")).toEqual([]);
    expect(requiredSignersFromTxCbor("84a10e")).toEqual([]);
  });
});

it("distinguishes witness keys from required signers", () => {
  expect(witnessSignersFromTxCbor(encodeMinimalTx([SIGNER_1]))).toEqual([]);
  const cbor = "84a0a100d9010281825820" + "00".repeat(32) + "5840" + "00".repeat(64) + "f5f6";
  expect(witnessSignersFromTxCbor(cbor)).toHaveLength(1);
});
