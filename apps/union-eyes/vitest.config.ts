import { defineProject } from "vitest/config";
import react from "@vitejs/plugin-react";
import { censusTests, heavyTests, sharedExclude, sharedResolve, sharedSetupFiles } from "./vitest.shared";

export default defineProject({
  plugins: [react()],
  resolve: sharedResolve,
  test: {
    name: "union-eyes",
    setupFiles: sharedSetupFiles,
    // Route-matrix smoke and import-matrix tests dynamically import hundreds
    // of Next.js API route modules; cold module resolution on Windows +
    // monorepo-scale parallel runners can occasionally push individual
    // per-route imports past 60s. 120s gives comfortable headroom.
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // Container and child-process suites run in the union-eyes-heavy project (vitest.heavy.config.ts).
    sequence: { groupOrder: 1 },
    // Coverage measures the whole served source, not two files. tooling/ci/ue-coverage-baseline.mjs compares the totals of app, lib and db with
    // the committed coverage-baseline.json and fails when one falls.
    coverage: {
      provider: "v8",
      include: ["app/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}", "db/**/*.ts"],
      exclude: ["**/*.test.{ts,tsx}", "**/__tests__/**", "**/__mocks__/**", "**/*.d.ts"],
      reporter: ["text-summary", "json-summary", "json"],
      reportOnFailure: true,
      thresholds: {
        "app/api/auth_core/health/route.ts": { lines: 99, functions: 99, branches: 99, statements: 99 },
        "app/api/version/route.ts": { lines: 99, functions: 99, branches: 99, statements: 99 },
      },
    },
    exclude: [...sharedExclude, ...heavyTests, ...censusTests],
  },
} as unknown as Parameters<typeof defineProject>[0]);
