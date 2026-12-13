export type Inclusion = { confirmations: number; claimed: boolean; blockTime: number };

export async function waitForClaim(
  read: () => Promise<Inclusion | null>,
  update: (confirmations: number, blockTime?: number) => void,
  pause = () => new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  attempts = 90,
): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    const inclusion = await read();
    update(inclusion?.confirmations ?? 0, inclusion?.blockTime);
    if (inclusion?.claimed && inclusion.confirmations >= 3) return;
    if (i + 1 < attempts) await pause();
  }
  throw new Error("Confirmation is still pending. Check the submitted transaction again.");
}
