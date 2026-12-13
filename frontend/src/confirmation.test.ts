import { expect, it } from "vitest";
import { waitForClaim } from "./confirmation.js";
it("waits for inclusion, three confirmations and the claim bit", async () => {
  const observations = [null, {confirmations: 1, claimed: true}, {confirmations: 3, claimed: false}, {confirmations: 4, claimed: true}];
  const counts: number[] = [];
  await waitForClaim(async () => { const next = observations.shift(); return next ? {...next, blockTime: 1} : null; }, n => counts.push(n), async () => {});
  expect(counts).toEqual([0,1,3,4]);
});
it("does not claim success when inclusion times out", async () => {
  await expect(waitForClaim(async () => null, () => {}, async () => {}, 2)).rejects.toThrow("pending");
});
