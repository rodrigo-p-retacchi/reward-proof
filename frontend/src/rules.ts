import type { Campaign, Operator } from "./client.js";

export type Availability = { allowed: true } | { allowed: false; reason: string };

const allowed: Availability = { allowed: true };
const denied = (reason: string): Availability => ({ allowed: false, reason });

export function canPublish(campaign: Campaign, now: number): Availability {
  if (campaign.phase === "proposed") return denied("A root is already published.");
  if (now >= campaign.claimDeadline) return denied("The claim deadline has passed.");
  return allowed;
}

export function isOperator(operator: Operator, credentialHash: string | null): boolean {
  if (credentialHash === null) return false;
  const target = credentialHash.toLowerCase();
  if (operator.kind === "key") return operator.hash.toLowerCase() === target;
  return operator.quorumSigners?.some((signer) => signer.toLowerCase() === target) ?? false;
}

export function canClaim(campaign: Campaign, now: number): Availability {
  if (campaign.phase !== "proposed" || campaign.disputeEnd === null) {
    return denied("Claims open once a root is proposed and its dispute window ends.");
  }
  if (now < campaign.disputeEnd) return denied("Claims open when the dispute window ends.");
  if (now > campaign.claimDeadline) return denied("The claim deadline has passed.");
  return allowed;
}

export function canVeto(campaign: Campaign, now: number): Availability {
  if (campaign.phase !== "proposed" || campaign.disputeEnd === null) {
    return denied("There is no proposed root to veto.");
  }
  if (now >= campaign.disputeEnd) return denied("The dispute window has ended.");
  if (campaign.vetoes >= campaign.maxVetoes) return denied("The sponsor has used every veto.");
  return allowed;
}

export function canRefund(campaign: Campaign, now: number): Availability {
  if (now <= campaign.claimDeadline) return denied("Refunds open after the claim deadline.");
  return allowed;
}

export function isSponsor(campaign: Campaign, credentialHash: string | null): boolean {
  return credentialHash !== null && credentialHash.toLowerCase() === campaign.sponsor.toLowerCase();
}

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export type CampaignStatus = { label: string; tone: StatusTone; step: number };

export const STEPS = ["Funded", "Root published", "Dispute window", "Claims open", "Settled"] as const;

export function statusOf(campaign: Campaign, now: number): CampaignStatus {
  if (campaign.phase !== "proposed" && now > campaign.claimDeadline) return { label: "Closed, refund available", tone: "neutral", step: 4 };
  if (campaign.phase === "vetoed") return { label: "Split vetoed, waiting for a corrected split", tone: "danger", step: 1 };
  if (campaign.phase === "funded") return { label: "Funded, waiting for the split", tone: "neutral", step: 0 };
  if (campaign.disputeEnd !== null && now < campaign.disputeEnd) {
    return { label: "Dispute window open", tone: "warning", step: 2 };
  }
  if (now > campaign.claimDeadline) return { label: "Closed, refund available", tone: "neutral", step: 4 };
  if (campaign.balance === 0n) return { label: "All rewards claimed", tone: "info", step: 4 };
  return { label: "Claims open", tone: "success", step: 3 };
}
