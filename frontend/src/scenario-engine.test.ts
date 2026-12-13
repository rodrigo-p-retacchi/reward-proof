import {expect,it} from "vitest";
import {evaluateAction} from "./scenario-engine.js";
it("evaluates successful and rejected campaign spends offline", () => {
  expect(evaluateAction("claim",0).passed).toBe(true);
  expect(evaluateAction("claim",1)).toMatchObject({passed:false,reason:expect.stringContaining("is_set")});
  expect(evaluateAction("veto",2).passed).toBe(false);
  expect(evaluateAction("refund",0).passed).toBe(true);
  expect(evaluateAction("quorum",1).passed).toBe(false);
  expect(evaluateAction("quorum",2).passed).toBe(true);
  expect(evaluateAction("dispute",0).passed).toBe(true);
  expect(evaluateAction("dispute",1).passed).toBe(false);
  expect(evaluateAction("dispute",2).passed).toBe(true);
  expect(evaluateAction("dispute_reject",0).passed).toBe(true);
});
