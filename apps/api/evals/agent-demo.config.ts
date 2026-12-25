import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["evals/agent-demo.ts"], root: ".", testTimeout: 180_000, sequence: { concurrent: false } },
});
