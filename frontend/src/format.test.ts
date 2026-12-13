import { describe, expect, it } from "vitest";
import { formatAda, formatShare, readableError } from "./format.js";

describe("formatAda", () => {
  it("rounds to two decimals instead of truncating", () => {
    expect(formatAda(99_999_999n)).toBe("100.00");
    expect(formatAda(66_666_666n)).toBe("66.67");
    expect(formatAda(33_333_333n)).toBe("33.33");
    expect(formatAda(0n)).toBe("0.00");
    expect(formatAda(1_234_567_890n)).toBe("1,234.57");
  });
});

describe("formatShare", () => {
  it("returns a percentage with one decimal", () => {
    expect(formatShare(1n, 3n)).toBe("33.3%");
    expect(formatShare(0n, 0n)).toBe("0%");
  });
});

describe("readableError with provider responses", () => {
  const raw = (status: number, message = "The requested component has not been found.") =>
    new Error(JSON.stringify({ data: { status_code: status, error: "x", message }, headers: { date: "Sat" } }));

  it("turns a raw provider response into one short sentence", () => {
    expect(readableError(raw(404))).toBe("The network did not find this yet. If you just sent the transaction, wait a few seconds and try again.");
    expect(readableError(raw(429))).toContain("busy");
    expect(readableError(raw(403))).toContain("refused");
    expect(readableError(raw(503))).toContain("not responding");
    expect(readableError(raw(400, "Invalid address"))).toBe("Invalid address");
  });

  it("never shows headers or braces", () => {
    for (const status of [400, 402, 404, 429, 500]) {
      expect(readableError(raw(status))).not.toMatch(/[{}]|headers|date/);
    }
    expect(readableError(new Error("{not json"))).toBe("{not json");
    expect(readableError(new Error('{"unexpected":true}'))).toBe("The network provider returned an error. Try again.");
  });
});

describe("refused transactions", () => {
  const hash = "e7".repeat(32);

  it("explains a known ledger reason in plain words without the raw reply", () => {
    const text = readableError(new Error(`Transaction ${hash} was not accepted. the ledger refused the transaction Ledger reason: OutsideValidityInterval`));
    expect(text).toContain("The network refused the transaction, so nothing was spent.");
    expect(text).toContain("expired before it reached the network");
    expect(text).not.toContain("Network reason");
  });

  it("hides the raw JSON when a wallet coin was already spent", () => {
    const raw = `{"data":{"error":"Bad Request","message":"{\\"error\\":[\\"ConwayUtxowFailure (UtxoFailure (BadInputsUTxO (NonEmptySet ...)))\\"]}","status_code":400},"headers":{"cf-ray":"x"}}`;
    const text = readableError(new Error(`Transaction ${hash} was not accepted. the ledger refused the transaction Ledger reason: ${raw}`));
    expect(text).toContain("was already used. Wait for your last transaction to confirm");
    expect(text).not.toMatch(/headers|cf-ray|status_code|\{/);
  });

  it("shortens an unknown ledger reason to its error names", () => {
    const text = readableError(new Error(`Transaction ${hash} was not accepted. the ledger refused the transaction Ledger reason: {"x":"ConwayUtxowFailure (SomeNewFailure 1)","headers":{}}`));
    expect(text).toContain("Network reason: ConwayUtxowFailure, SomeNewFailure");
    expect(text).not.toContain("headers");
  });

  it("says when the network gave no reason", () => {
    const text = readableError(new Error(`Transaction ${hash} was not accepted. the ledger refused the transaction`));
    expect(text).toContain("No reason came back from the network.");
  });
});

describe("offline", () => {
  it.each(["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"])("explains %s in plain words", (message) => {
    expect(readableError(new TypeError(message))).toBe("Could not reach the network, so nothing was sent. Check your connection and try again.");
  });
});

describe("deadline too early", () => {
  it("explains the builder's deadline check in plain words", () => {
    expect(readableError(new Error("claimDeadline must be at least 1797181768000"))).toMatch(/too short.*longer/);
  });
});
