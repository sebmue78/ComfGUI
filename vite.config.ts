import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build:demo` packs everything into one HTML file (the clickable demo);
// the normal build is the app that talks to a real ComfyUI.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "demo" ? [viteSingleFile()] : [])],
  build: { outDir: mode === "demo" ? "dist-demo" : "dist", assetsInlineLimit: mode === "demo" ? 100_000_000 : 4096 },
}));
