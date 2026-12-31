import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // The real package throws outside a react-server bundling context.
      "server-only": path.resolve(import.meta.dirname, "test/helpers/empty-module.ts"),
      "client-only": path.resolve(import.meta.dirname, "test/helpers/empty-module.ts"),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Each test file gets its own worker + module graph, so per-file
    // `process.env.DATABASE_URL` overrides yield isolated SQLite files.
    isolate: true,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
