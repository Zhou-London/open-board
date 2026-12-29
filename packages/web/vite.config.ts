import path from "node:path";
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

function hoistResponsiveUtilitiesCss(css: string): string {
  const bpMap: Record<string, string> = {
    "30rem": "bp-xs",
    "40rem": "bp-sm",
    "48rem": "bp-md",
    "64rem": "bp-lg",
    "75rem": "bp-xl",
  };
  const utilHeader = "@layer utilities{";
  const utilStart = css.indexOf(utilHeader);
  if (utilStart < 0) return css;

  // Find matching closing brace for @layer utilities{...}
  let depth = 1;
  let pos = utilStart + utilHeader.length;
  while (pos < css.length && depth > 0) {
    if (css[pos] === "{") depth += 1;
    else if (css[pos] === "}") depth -= 1;
    pos += 1;
  }
  const utilEnd = pos - 1;
  const body = css.slice(utilStart + utilHeader.length, utilEnd);

  const extracted: string[] = [];
  let outBody = "";
  let i = 0;
  const mediaRe = /@media\s*\(\s*min-width\s*:\s*(30rem|40rem|48rem|64rem|75rem)\s*\)\s*\{/g;
  while (i < body.length) {
    mediaRe.lastIndex = i;
    const match = mediaRe.exec(body);
    if (!match) {
      outBody += body.slice(i);
      break;
    }
    outBody += body.slice(i, match.index);
    let mDepth = 1;
    let j = match.index + match[0].length;
    while (j < body.length && mDepth > 0) {
      if (body[j] === "{") mDepth += 1;
      else if (body[j] === "}") mDepth -= 1;
      j += 1;
    }
    const block = body.slice(match.index, j);
    extracted.push(`@layer ${bpMap[match[1]]}{${block}}`);
    i = j;
  }

  if (extracted.length === 0) return css;
  return `${css.slice(0, utilStart + utilHeader.length)}${outBody}${css.slice(utilEnd)}${extracted.join("")}`;
}

function layerResponsiveUtilities(): Plugin {
  return {
    name: "layer-responsive-utilities",
    generateBundle(_opts, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type === "asset" && asset.fileName.endsWith(".css") && typeof asset.source === "string") {
          asset.source = hoistResponsiveUtilitiesCss(asset.source);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [stripNotoExtraFontFace(), layerResponsiveUtilities(), react(), tailwindcss()],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "react-router-dom",
      "@heroui/react",
      "react-aria",
      "react-aria-components",
      "lucide-react",
    ],
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@open-board/core": path.resolve(__dirname, "../core/src/index.ts"),
    },
  },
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
    outDir: "dist",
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
