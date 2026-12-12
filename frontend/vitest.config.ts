import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { dedupe: ["@meshsdk/core", "@meshsdk/transaction", "@meshsdk/core-cst", "@meshsdk/common"] },
  test: {
    environmentMatchGlobs: [["src/**/*.dom.test.ts", "happy-dom"]],
  },
});
