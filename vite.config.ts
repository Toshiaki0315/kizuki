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
      // render.ts builds and draws the screen, app.ts connects it to the Tauri events and main.ts
      // starts it: the GUI tests in e2e/ run them. The state, the actions and the work (state.ts,
      // actions.ts, work.ts) are unit tested with api.ts stood in for.
      exclude: ["src/__tests__/**", "src/app.ts", "src/render.ts", "src/api.ts", "src/main.ts", "src/types.ts"],
      reporter: ["text-summary", "text"],
      thresholds: { statements: 90, lines: 90, functions: 90, branches: 85 },
    },
  },
});
