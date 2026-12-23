import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { defineConfig, loadEnv } from "vite";
import { isLocale, LOCALES } from "./src/client/i18n/locales.ts";

const root = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");

export default defineConfig(({ mode }) => {
  // UI language is fixed per build: VITE_LOCALE=ja npm run build. Unknown values fail the build.
  const requested = loadEnv(mode, root, "VITE_").VITE_LOCALE || LOCALES[0];
  if (!isLocale(requested)) {
    throw new Error(`VITE_LOCALE must be one of ${LOCALES.join(", ")} (got "${requested}")`);
  }
  return {
    // Relative base: dist/ works from any static host or sub-path.
    base: "./",
    define: { "import.meta.env.VITE_LOCALE": JSON.stringify(requested) },
    plugins: [
      solid(),
      { name: "html-lang", transformIndexHtml: (html: string) => html.replace(/<html lang="[^"]*">/, `<html lang="${requested}">`) },
    ],
    server: {
      fs: {
        // Vite's defaults, with the `.git` rule anchored to this project: worktrees created by
        // git-kura live under `<repo>/.git/kura/worktrees/`, which the unanchored `**/.git/**` denies wholesale.
        deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", `${root}/**/.git/**`],
      },
    },
    build: { target: "es2022", outDir: "dist" },
  };
});
