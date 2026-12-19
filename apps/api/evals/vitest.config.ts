import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["evals/**/*.eval.ts"], root: ".", testTimeout: 60_000 },
});
