import { defineConfig } from "vite";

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
});
