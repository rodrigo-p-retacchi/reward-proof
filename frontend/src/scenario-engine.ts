import { EvaluationOptions, PlutusVM, uplc } from "scalus";
import { attribute, attributeBreakdown, treeFor, type LpEvent } from "reward-proof-off-chain";
import fixture from "../../blueprint/scenario.json";

const vm = new PlutusVM(EvaluationOptions.mainnet("PlutusV3"));
const program = uplc.decodeProgram(fixture.compiledCode);
const actions = ["claim","veto","refund","quorum","republish","dispute","dispute_reject"] as const;
export type ProtocolAction = typeof actions[number];

export function evaluateAction(action: ProtocolAction, prior: number) {
  if (!Number.isInteger(prior) || prior < 0 || prior > 2) throw new Error("Fixture input outside its range");
  const result = vm.evaluateScript(program, [actions.indexOf(action), prior].map(n => n.toString(16).padStart(2,"0")));
  return { passed:result.isSuccess, reason:result.logs.at(-1) ?? result.error?.message ?? "Validator accepted the transaction context" };
}

export type EventKind = "mint" | "burn" | "transfer";
export type PositionEvent = { kind:EventKind; holder:number; receiver:number; quantity:number; slot:number };
export type Scenario = { budget:number; end:number; holders:number; events:PositionEvent[] };

export function split(scenario: Scenario, version: 1 | 2) {
  const holder = (id:number, qty:number) => ({pkh:(id+1).toString(16).padStart(56,"0"), skh:"00".repeat(28), qty:BigInt(qty)});
  const events: LpEvent[] = scenario.events.map((e,i) => ({
    slot:e.slot, txHash:i.toString(16).padStart(64,"0"),
    mints:e.kind === "mint" ? [holder(e.holder,e.quantity)] : [],
    burns:e.kind === "burn" ? [holder(e.holder,e.quantity)] : [],
    ...(e.kind === "transfer" ? {transfersOut:[holder(e.holder,e.quantity)], transfersIn:[holder(e.receiver,e.quantity)]} : {}),
  }));
  const options = {budget:BigInt(scenario.budget), fromSlot:0, toSlot:scenario.end, version};
  const leaves = attribute(events,options);
  return {leaves, breakdown:attributeBreakdown(events,options), tree:leaves.length ? treeFor(leaves) : null};
}
