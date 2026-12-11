export function formatAmount(amount: bigint, unit: string): string {
  if (unit !== "lovelace") return `${amount.toString()} ${unit}`;
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toString()}${fraction ? `.${fraction}` : ""} ADA`;
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const clock = [hours, minutes, seconds].map((n) => n.toString().padStart(2, "0")).join(":");
  return days > 0 ? `${days}d ${clock}` : clock;
}

export function readableError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "object" && error !== null) {
    const { info, message, code } = error as { info?: unknown; message?: unknown; code?: unknown };
    if (typeof info === "string" && info) return info;
    if (typeof message === "string" && message) return message;
    if (code === -3 || code === 2) return "The request was declined in the wallet.";
  }
  if (typeof error === "string" && error) return error;
  return "Something went wrong. Try again.";
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatAda(amount: bigint): string {
  const cents = (amount + 5_000n) / 10_000n;
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, "0");
  return `${whole.toLocaleString("en-US")}.${fraction}`;
}

export function formatShare(part: bigint, total: bigint): string {
  if (total === 0n) return "0%";
  const tenths = (part * 1000n) / total;
  return `${(Number(tenths) / 10).toFixed(1)}%`;
}
