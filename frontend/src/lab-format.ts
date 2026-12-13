// Human units for the Scenario lab: names instead of indexes, ADA instead of
// lovelace, and days of the window instead of slots.
import { formatAda } from "./format.js";

const NAMES = ["Alice", "Bob", "Carol", "Dave", "Erin", "Frank", "Grace", "Heidi", "Ivan", "Judy", "Mallory", "Niaj"];

export function holderName(index: number): string {
  return NAMES[index] ?? `Holder ${index + 1}`;
}

/** Holder index from a lab leaf key (the engine uses holder + 1 as the key hash). */
export function holderOfKey(pkh: string): number {
  return Number(BigInt(`0x${pkh}`)) - 1;
}

export function ada(lovelace: bigint | number): string {
  return `${formatAda(BigInt(lovelace))} ADA`;
}

export function lovelaceTip(lovelace: bigint | number): string {
  return `${BigInt(lovelace).toLocaleString("en-US")} lovelace`;
}

/** A window of slots 0..end has end + 1 days; slot 0 is day 1. */
export function windowDays(end: number): number {
  return end + 1;
}

export function dayOf(slot: number): number {
  return slot + 1;
}

export function dayText(slot: number, end: number): string {
  return `day ${dayOf(slot)} of ${windowDays(end)}`;
}

export function slotTip(slot: number): string {
  return `slot ${slot}`;
}

export function percent(part: bigint, total: bigint): string {
  if (total === 0n) return "0%";
  const tenths = (part * 1000n + total / 2n) / total;
  const whole = tenths / 10n;
  const rest = tenths % 10n;
  return rest === 0n ? `${whole}%` : `${whole}.${rest}%`;
}
