import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Demo-only config — NOT used by the real app or its build. Serves the exact
 * same pos.html/PosScreen the real Tauri shell does, with one swap: every
 * `@tauri-apps/api/core` import resolves to src/demo/mock-tauri-core.ts
 * instead of the real Tauri bridge, so the POS screen can be clicked through
 * in a plain browser tab with no Rust runtime and no paired device. See that
 * file's own docs for what's mocked and why. A different port (1423) than
 * the real dev server's reserved 1420/1421 so the two can never collide.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@tauri-apps/api/core": resolve(import.meta.dirname, "src/demo/mock-tauri-core.ts"),
    },
  },
  server: {
    port: 1423,
    strictPort: true,
  },
});
