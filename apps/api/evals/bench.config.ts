import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["evals/bench.ts"], root: ".", testTimeout: 120_000, reporters: ["dot"] },
});
