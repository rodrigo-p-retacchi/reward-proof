import { bitmapEmpty, bitmapSet, verifyProof } from "reward-proof-off-chain";
import { evaluateAction, split, type PositionEvent, type ProtocolAction, type Scenario } from "./scenario-engine.js";
import { ada, dayText, holderName, holderOfKey } from "./lab-format.js";

/** One-line goal per preset. */
export const presets = {
  late: "Compare equal mints made at the start and end of the window.",
  transfer: "See how a mid-window transfer reduces only the sender's weight.",
  double: "Claim once, then try to claim the same leaf again.",
  veto: "Republish between vetoes and test the sponsor's two-veto limit.",
  quorum: "Try one approval, then meet the two-of-three threshold.",
  refund: "Refund the remaining budget after the deadline with unclaimed leaves.",
  dispute: "A holder locks a 5 ADA bond to pause claims until the quorum upholds or rejects the dispute.",
  throughput: "Compare 500 and 16,000 claims at 1 per block (N = 1) vs 16 shards (N = 16).",
} as const;
export type Preset = keyof typeof presets;

/** Human title per preset, shown in the preset list and the selector. */
export const titles: Record<Preset, string> = {
  late: "Early vs late minter",
  transfer: "Transfer mid-window",
  double: "Double claim",
  veto: "Veto limit",
  quorum: "Quorum threshold",
  refund: "Refund after deadline",
  dispute: "Holder dispute",
  throughput: "16,000 holders claiming at once",
};

export function throughputEstimate(holders: number, shards: number, blockSec = 20): { blocks: number; seconds: number; label: string } {
  const blocks = Math.ceil(holders / Math.max(1, shards));
  const seconds = blocks * blockSec;
  if (seconds >= 86_400) {
    return { blocks, seconds, label: `${blocks.toLocaleString("en-US")} blocks (~${(seconds / 86_400).toFixed(1)} days)` };
  }
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const time = hours > 0 ? `${hours}h ${mins}m` : `${mins}m ${secs}s`;
  return { blocks, seconds, label: `${blocks.toLocaleString("en-US")} blocks (~${time})` };
}

const mint = (holder: number, slot: number): PositionEvent => ({ holder, slot, kind: "mint", quantity: 100, receiver: 0 });
export function example(id: Preset): Scenario {
  const holders = id === "throughput" ? 500 : id === "late" || id === "transfer" ? 2 : 5;
  const events = Array.from({ length: holders }, (_, i) => mint(i, id === "late" && i === 1 ? 99 : 0));
  if (id === "transfer") events.push({ kind: "transfer", holder: 0, receiver: 1, slot: 50, quantity: 50 });
  return { budget: holders * 10_000_000, holders, end: 99, events };
}

export type StepChange = { label: string; before: string; after: string };

export type Step = {
  label: string;
  passed: boolean;
  /** Validator verdict text, with a remedy when it fails. */
  reason: string;
  balance: bigint;
  bitmap: string;
  /** One plain sentence: what happened in this step. */
  sentence?: string;
  /** The contract check this step exercises, or why there is none. */
  rule?: string;
  /** Values this step changed besides the balance and the claim bitmap. */
  changes?: StepChange[];
  /** False for steps that only feed the off-chain split. */
  checked?: boolean;
};

export const RULES = {
  fund: "campaign.ak create: the output holds the budget and one campaign token, vetoes == 0",
  event: "No contract check. LP events only feed the off-chain split that the root commits to.",
  claim: "campaign.ak Claim: bitmap.set(claimed, index) needs the bit unset, and the Merkle proof must match the root",
  merkle: "campaign.ak Claim: root_from_proof(leaf_hash(index, pkh, skh, amount), index, proof) == root",
  veto: "campaign.ak Veto: datum.vetoes < datum.max_vetoes and upper <= dispute_end",
  republish: "campaign.ak Publish: dispute_end >= upper + dispute_window",
  quorum: "quorum.ak approved: count(signers in extra_signatories) >= threshold",
  refund: "campaign.ak Refund: lower > datum.claim_deadline and the sponsor signs",
  dispute: "sharded.ak OpenDispute / ClaimShard / ResolveDispute: bond locked in Config, cfg.disputes == [] required for ClaimShard, quorum resolves",
  dispute_reject: "sharded.ak ResolveDispute(uphold=False): bond stays in Config budget and disputes clear",
} as const;

/** What each contract check means, in plain words. The exact rule above stays one click away. */
export const PLAIN_RULES: Record<string, string> = {
  [RULES.fund]: "The contract accepts it: the campaign holds the full budget and its own token.",
  [RULES.event]: "Nothing on chain yet. This LP change only counts toward the split.",
  [RULES.claim]: "Each holder can claim once, and only the amount in the published split.",
  [RULES.merkle]: "The claim must match the published split exactly.",
  [RULES.veto]: "The sponsor can veto only during the dispute window, and only a limited number of times.",
  [RULES.republish]: "A corrected split opens a fresh dispute window.",
  [RULES.quorum]: "Publishing needs enough operator signatures.",
  [RULES.refund]: "Only the sponsor can take back what is left, and only after the deadline.",
  [RULES.dispute]: "An open dispute pauses claims until the quorum decides. The bond is held meanwhile.",
  [RULES.dispute_reject]: "A rejected dispute keeps the bond in the campaign budget.",
};

const SOURCE = "https://github.com/rodrigo-p-retacchi/reward-proof/blob/0b9339aec8b0f4a83d186bf792bf36867bfc4871/on-chain/lib/reward_proof";

/** Where each check lives in the validator source, so a reader can see the real code. */
export const RULE_SOURCE: Record<string, string> = {
  [RULES.fund]: `${SOURCE}/campaign.ak#L22`,
  [RULES.claim]: `${SOURCE}/campaign.ak#L113`,
  [RULES.merkle]: `${SOURCE}/campaign.ak#L113`,
  [RULES.veto]: `${SOURCE}/campaign.ak#L192`,
  [RULES.republish]: `${SOURCE}/campaign.ak#L151`,
  [RULES.quorum]: `${SOURCE}/quorum.ak#L14`,
  [RULES.refund]: `${SOURCE}/campaign.ak#L140`,
  [RULES.dispute]: `${SOURCE}/sharded.ak#L260`,
  [RULES.dispute_reject]: `${SOURCE}/sharded.ak#L313`,
};

function eventSentence(event: PositionEvent, end: number): string {
  const who = holderName(event.holder);
  const when = dayText(event.slot, end);
  if (event.kind === "mint") return `On ${when}, ${who} mints ${event.quantity} LP.`;
  if (event.kind === "burn") return `On ${when}, ${who} burns ${event.quantity} LP.`;
  return `On ${when}, ${who} sends ${event.quantity} LP to ${holderName(event.receiver)}.`;
}

export function stepsFor(id: Preset, scenario: Scenario): Step[] {
  const { leaves, tree } = split(scenario, 2);
  let balance = BigInt(scenario.budget);
  let bitmap = bitmapEmpty(Math.max(1, leaves.length));
  const steps: Step[] = [
    {
      label: "Fund campaign",
      passed: true,
      reason: "Initial reward budget (lovelace)",
      balance,
      bitmap,
      sentence: `The sponsor locks ${ada(balance)} in the campaign.`,
      rule: RULES.fund,
      changes: [{ label: "Campaign balance", before: ada(0), after: ada(balance) }],
    },
  ];
  if (id === "late" || id === "transfer") {
    const position = new Map<number, number>();
    for (const event of [...scenario.events].sort((a, b) => a.slot - b.slot)) {
      const changes: StepChange[] = [];
      const move = (holder: number, delta: number) => {
        const before = position.get(holder) ?? 0;
        const after = Math.max(0, before + delta);
        position.set(holder, after);
        changes.push({ label: `${holderName(holder)}'s LP`, before: `${before} LP`, after: `${after} LP` });
      };
      if (event.kind === "mint") move(event.holder, event.quantity);
      else if (event.kind === "burn") move(event.holder, -event.quantity);
      else {
        move(event.holder, -event.quantity);
        move(event.receiver, event.quantity);
      }
      steps.push({
        label: `Slot ${event.slot}: holder ${event.holder + 1} · ${event.kind} ${event.quantity} LP`,
        passed: true,
        reason: "Shared LP attribution rule",
        balance,
        bitmap,
        sentence: eventSentence(event, scenario.end),
        rule: RULES.event,
        changes,
        checked: false,
      });
    }
    return steps;
  }
  if (id === "throughput") {
    const t500x1 = throughputEstimate(500, 1);
    const t500x16 = throughputEstimate(500, 16);
    const t16kx1 = throughputEstimate(16_000, 1);
    const t16kx16 = throughputEstimate(16_000, 16);
    const summaryChanges: StepChange[] = [
      { label: "500 holders, budget in 1 part → 16 parts", before: t500x1.label, after: t500x16.label },
      { label: "16,000 holders, budget in 1 part → 16 parts", before: t16kx1.label, after: t16kx16.label },
    ];
    steps[0] = {
      ...steps[0]!,
      sentence: `The budget is split into 16 parts, so 16 holders can claim in the same block. 16,000 holders finish in ${t16kx16.label} instead of ${t16kx1.label}, and 500 holders in ${t500x16.label} instead of ${t500x1.label}.`,
      changes: summaryChanges,
    };
    for (const leaf of leaves) {
      const passed = verifyProof(leaf, tree!.proofFor(leaf.index), tree!.root);
      if (passed) {
        balance -= leaf.amount;
        bitmap = bitmapSet(bitmap, leaf.index);
      }
      const shardIdx = leaf.index % 16;
      const shardedBlock = Math.floor(leaf.index / 16) + 1;
      steps.push({
        label: `Modeled block ${shardedBlock} (N=16) · shard ${shardIdx} · claim leaf ${leaf.index}`,
        passed,
        reason: `Shard ${shardIdx} spends independently with Config as reference input · N=1 takes block ${leaf.index + 1}, N=16 takes block ${shardedBlock}`,
        balance,
        bitmap,
        sentence: `${holderName(holderOfKey(leaf.pkh))} claims ${ada(leaf.amount)} from part ${shardIdx + 1} in block ${shardedBlock}. With the budget in one part, this claim would wait until block ${leaf.index + 1}.`,
        rule: RULES.merkle,
        changes: leaf.index === leaves.length - 1 ? summaryChanges : [],
      });
    }
    return steps;
  }
  const actions: Record<"double" | "veto" | "quorum" | "refund" | "dispute", [ProtocolAction, number][]> = {
    double: [["claim", 0], ["claim", 1]],
    veto: [["veto", 0], ["republish", 1], ["veto", 1], ["republish", 2], ["veto", 2]],
    quorum: [["quorum", 1], ["quorum", 2]],
    refund: [["refund", 0]],
    dispute: [["dispute", 0], ["dispute", 1], ["dispute", 2], ["dispute_reject", 0]],
  };
  const first = leaves[0] ? holderName(holderOfKey(leaves[0].pkh)) : holderName(0);
  const sentences: Record<ProtocolAction, (prior: number) => string> = {
    claim: (prior) => (prior === 0 ? `${first} claims ${ada(10_000_000)}.` : `${first} tries to claim the same reward again.`),
    veto: (prior) =>
      prior < 2 ? `The sponsor vetoes the published root (veto ${prior + 1} of 2).` : "The sponsor tries a third veto.",
    republish: () => "The operator publishes a corrected root.",
    quorum: (prior) => `The operator publishes the root with ${prior} of 3 signatures.`,
    refund: () => "After the claim deadline, the sponsor takes back the unclaimed budget.",
    dispute: (prior) =>
      prior === 0
        ? `${first} opens a dispute with a 5.00 ADA bond and a written reason.`
        : prior === 1
          ? `${first} tries to claim while the dispute is open.`
          : "The quorum upholds the dispute: the 5.00 ADA bond returns to the holder and the root is vetoed.",
    dispute_reject: () =>
      "Alternative outcome: the quorum rejects the dispute, keeping the 5.00 ADA bond in the campaign budget.",
  };
  for (const [action, prior] of actions[id]) {
    const verdict = evaluateAction(action, prior);
    const before = balance;
    if (verdict.passed && action === "claim") {
      balance -= 10_000_000n;
      bitmap = bitmapSet(bitmap, 0);
    }
    if (verdict.passed && action === "refund") balance = 0n;
    if (verdict.passed && action === "dispute_reject") balance += 5_000_000n;
    const remedy =
      action === "claim"
        ? "Choose an unclaimed leaf. A spent leaf cannot be claimed again."
        : action === "veto"
          ? "The veto limit is exhausted. A further veto needs a new campaign with different terms."
          : action === "dispute"
            ? "Wait for the quorum to resolve all open disputes before claiming."
            : "Supply approvals from at least two distinct quorum members.";
    const stepLabel =
      action === "quorum"
        ? `Publish with ${prior} of 3 signers`
        : action === "dispute"
          ? prior === 0
            ? "Open dispute (5 ADA bond)"
            : prior === 1
              ? "Claim blocked while disputed"
              : "Quorum upholds dispute"
          : action === "dispute_reject"
            ? "Quorum rejects dispute"
            : action;
    steps.push({
      label: stepLabel,
      ...verdict,
      reason: verdict.passed ? verdict.reason : verdict.reason + " · " + remedy,
      balance,
      bitmap,
      sentence: sentences[action](prior),
      rule: RULES[action],
      changes: before === balance ? [] : [{ label: "Campaign balance", before: ada(before), after: ada(balance) }],
    });
  }
  return steps;
}
