import { defineConfig } from "vite";

// The browser app. wrangler serves dist/ as static assets, with worker/index.ts answering /api.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: { outDir: "dist", emptyOutDir: true },
});
