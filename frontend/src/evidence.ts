function canonical(value: unknown): string {
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function fingerprint(facts: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonical(facts));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type Evidence = { schema: string; facts: unknown; fingerprint: string };

export async function makeEvidence(schema: string, facts: unknown): Promise<Evidence> {
  return { schema, facts: JSON.parse(canonical({ schema, ...(facts as object) })), fingerprint: await fingerprint({ schema, ...(facts as object) }) };
}

export function evidenceJson(evidence: Evidence): string {
  return JSON.stringify(evidence, null, 2);
}

export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const anchor = Object.assign(document.createElement("a"), { href: url, download: filename });
  anchor.click();
  URL.revokeObjectURL(url);
}
