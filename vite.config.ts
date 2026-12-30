import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Strips the monolithic ~2.5MB `noto-sans-sc-extra-*` fallback @font-face block
 * so only frequency-sliced <=41KB woff2 chunks emit.
 */
function stripNotoExtraFontFace(): Plugin {
  return {
    name: "strip-noto-extra-font-face",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("@fontsource/noto-sans-sc") || !id.endsWith(".css")) {
        return null;
      }
      const next = code.replace(/@font-face\s*\{[^}]*noto-sans-sc-extra-[^}]*\}\s*/g, "");
      return next === code ? null : { code: next, map: null };
    },
  };
}

export default defineConfig({
  plugins: [stripNotoExtraFontFace(), react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4450",
        changeOrigin: true,
      },
      "/ws": {
        target: "http://127.0.0.1:4450",
        ws: true,
        changeOrigin: true,
      },
      "/mcp": {
        target: "http://127.0.0.1:4450",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist/web",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-heroui": ["@heroui/react", "react-aria", "react-aria-components"],
          "vendor-highlight": ["highlight.js"],
          "vendor-markdown": [
            "react-markdown",
            "remark-gfm",
            "remark-math",
            "rehype-raw",
            "rehype-sanitize",
            "rehype-katex",
            "katex",
          ],
        },
      },
    },
  },
});
