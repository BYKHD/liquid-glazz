import { readFileSync } from "node:fs";
import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.tsx"],
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  // Vite handles ?raw by itself; this build does not. Embed the same shipped rules for copied shadow roots.
  plugins: [{
    name: "glass-shadow-styles",
    load(id) {
      if (id.endsWith("/style.css?raw"))
        return `export default ${JSON.stringify(readFileSync(id.slice(0, -4), "utf8"))}`;
    },
  }],
  copy: ["src/style.css"],
});
