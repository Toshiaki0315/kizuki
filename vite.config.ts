import { defineConfig } from "vitest/config";

// Settings recommended for Tauri v2: fixed dev port matching tauri.conf.json devUrl.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/.venv/**"] },
  },
  build: {
    target: "safari14",
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    include: ["src/__tests__/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // app.ts wires the panels to the Tauri commands (api.ts) and main.ts starts it: the GUI
      // tests in e2e/ run them, so only the logic and UI modules count for unit coverage.
      exclude: ["src/__tests__/**", "src/app.ts", "src/api.ts", "src/main.ts", "src/types.ts"],
      reporter: ["text-summary", "text"],
      thresholds: { statements: 90, lines: 90, functions: 90, branches: 85 },
    },
  },
});
