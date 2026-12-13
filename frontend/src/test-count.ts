import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Counted when the page is built, so the overview never shows a stale or typed-in number.

const AIKEN_TEST = /^\s*test\s+[a-z_][a-z0-9_]*\s*\(/gm;
const TS_TEST = /\b(?:it|test)(?:\.skip|\.only)?\s*\(\s*["'`]/g;
const TS_EACH = /\b(?:it|test)\.each\s*\(/g;

function files(dir: string, keep: (name: string) => boolean): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "build" || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path, keep) : keep(entry.name) ? [path] : [];
  });
}

export function countInSource(text: string, language: "aiken" | "ts"): number {
  if (language === "aiken") return text.match(AIKEN_TEST)?.length ?? 0;
  return (text.match(TS_TEST)?.length ?? 0) + (text.match(TS_EACH)?.length ?? 0);
}

/** Test cases declared in the on-chain, off-chain and frontend suites under `root`. */
export function countTests(root: string): number {
  const aiken = files(join(root, "on-chain"), (n) => n.endsWith(".ak"));
  const ts = [
    ...files(join(root, "off-chain", "src"), (n) => n.endsWith(".test.ts")),
    ...files(join(root, "frontend", "src"), (n) => n.endsWith(".test.ts")),
  ];
  return (
    aiken.reduce((sum, path) => sum + countInSource(readFileSync(path, "utf8"), "aiken"), 0) +
    ts.reduce((sum, path) => sum + countInSource(readFileSync(path, "utf8"), "ts"), 0)
  );
}
