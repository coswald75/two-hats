import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Each ui:// resource builds to one self-contained HTML file with its assets inlined.
export default defineConfig({
  root: "ui",
  plugins: [viteSingleFile()],
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: "ui/board.html" },
  },
});
