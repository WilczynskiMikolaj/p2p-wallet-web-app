import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/browser/*.browser.ts"],
    globalSetup: ["./tests/support/cluster.ts"],
    testTimeout: 75_000,
  },
});
