import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { dedupe: ["@meshsdk/core", "@meshsdk/transaction", "@meshsdk/core-cst", "@meshsdk/common"] },
  test: {
    environmentMatchGlobs: [["src/**/*.dom.test.ts", "happy-dom"]],
    // Playwright runs the browser suite in e2e/ on its own (just e2e).
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
});
