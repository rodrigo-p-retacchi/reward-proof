import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const SENTINEL = "preprodSENTINELKEY0123456789abcdefgh";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe("production bundle", () => {
  const out = mkdtempSync(join(tmpdir(), "reward-proof-bundle-"));
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it("never contains the Blockfrost key and ships no source maps", async () => {
    const root = process.cwd();
    execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", out, "--emptyOutDir", "--logLevel", "silent"], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", BLOCKFROST_PROJECT_ID: SENTINEL },
      stdio: "pipe",
    });
    const built = files(out);
    expect(built.some((path) => /enable-wallet-.*\.js$/.test(path))).toBe(true);
    expect(built.length).toBeGreaterThan(0);
    for (const path of built) {
      const text = readFileSync(path, "latin1");
      expect(text.includes(SENTINEL), path).toBe(false);
      expect(/\b(preprod|preview|mainnet)[A-Za-z0-9]{32}\b/.test(text), path).toBe(false);
    }
    expect(built.filter((path) => path.endsWith(".map"))).toEqual([]);
  }, 240_000);
});
