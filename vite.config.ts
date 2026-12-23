import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");

export default defineConfig({
  // Relative base: dist/ works from any static host or sub-path.
  base: "./",
  plugins: [solid()],
  server: {
    fs: {
      // Vite's defaults, with the `.git` rule anchored to this project: worktrees created by
      // git-kura live under `<repo>/.git/kura/worktrees/`, which the unanchored `**/.git/**` denies wholesale.
      deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", `${root}/**/.git/**`],
    },
  },
  build: { target: "es2022", outDir: "dist" },
});
