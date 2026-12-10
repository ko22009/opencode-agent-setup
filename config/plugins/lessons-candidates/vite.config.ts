import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"

// The GUI entry lives at the package root, not the preset's default `src/gui.tsx`.
export default defineConfig({
  plugins: [gui({ entry: "gui.tsx", outFile: "dist/gui-experimental.cjs" })],
})
