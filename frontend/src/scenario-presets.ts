import { bitmapEmpty, bitmapSet, verifyProof } from "reward-proof-off-chain";
import { evaluateAction, split, type PositionEvent, type ProtocolAction, type Scenario } from "./scenario-engine.js";

export const presets = {
  late: "Compare equal mints made at the start and end of the window.",
  transfer: "See how a mid-window transfer reduces only the sender's weight.",
  double: "Claim once, then try to claim the same leaf again.",
  veto: "Republish between vetoes and test the sponsor's two-veto limit.",
  quorum: "Try one approval, then meet the two-of-three threshold.",
  refund: "Refund the remaining budget after the deadline with unclaimed leaves.",
  throughput: "Model 500 individual claims at one claim per block.",
} as const;
export type Preset = keyof typeof presets;
const mint = (holder:number, slot:number): PositionEvent => ({holder,slot,kind:"mint",quantity:100,receiver:0});
export function example(id:Preset): Scenario {
  const holders = id === "throughput" ? 500 : id === "late" || id === "transfer" ? 2 : 5;
  const events = Array.from({length:holders},(_,i)=>mint(i,id === "late" && i===1 ? 99 : 0));
  if (id === "transfer") events.push({kind:"transfer",holder:0,receiver:1,slot:50,quantity:50});
  return { budget:holders*10_000_000, holders, end:99, events };
}
export type Step = { label:string; passed:boolean; reason:string; balance:bigint; bitmap:string };
export function stepsFor(id:Preset, scenario:Scenario): Step[] {
  const {leaves,tree} = split(scenario,2);
  let balance = BigInt(scenario.budget);
  let bitmap = bitmapEmpty(Math.max(1,leaves.length));
  const steps:Step[] = [{label:"Fund campaign",passed:true,reason:"Initial reward budget (lovelace)",balance,bitmap}];
  if (id === "late" || id === "transfer") {
    for (const event of [...scenario.events].sort((a,b)=>a.slot-b.slot)) steps.push({
      label:`Slot ${event.slot}: holder ${event.holder+1} · ${event.kind} ${event.quantity} LP`,
      passed:true,reason:"Shared LP attribution rule",balance,bitmap});
    return steps;
  }
  if (id === "throughput") {
    for (const leaf of leaves) {
      const passed = verifyProof(leaf,tree!.proofFor(leaf.index),tree!.root);
      if (passed) {balance -= leaf.amount; bitmap = bitmapSet(bitmap,leaf.index);}
      steps.push({label:`Modeled block ${leaf.index+1} · claim leaf ${leaf.index}`,passed,reason:"Merkle membership check · modeled block schedule",balance,bitmap});
    }
    return steps;
  }
  const actions: Record<"double"|"veto"|"quorum"|"refund", [ProtocolAction,number][]> = {
    double:[["claim",0],["claim",1]], veto:[["veto",0],["republish",1],["veto",1],["republish",2],["veto",2]],
    quorum:[["quorum",1],["quorum",2]], refund:[["refund",0]],
  };
  for (const [action,prior] of actions[id]) {
    const verdict=evaluateAction(action,prior);
    if (verdict.passed && action === "claim") {balance -= 10_000_000n; bitmap=bitmapSet(bitmap,0);}
    if (verdict.passed && action === "refund") balance=0n;
    const remedy = action === "claim" ? "Choose an unclaimed leaf. A spent leaf cannot be claimed again." :
      action === "veto" ? "The veto limit is exhausted. A further veto needs a new campaign with different terms." :
      "Supply approvals from at least two distinct quorum members.";
    steps.push({label:action === "quorum" ? `Publish with ${prior} of 3 signers` : action, ...verdict,reason:verdict.passed ? verdict.reason : verdict.reason+" · "+remedy,balance,bitmap});
  }
  return steps;
}
