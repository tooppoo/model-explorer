import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Cloudflare Workers Builds reads .node-version, not mise.toml; the two must name the same Node.
it(".node-version names the Node version pinned in mise.toml", () => {
  const pinned = /^node\s*=\s*"([^"]+)"/m.exec(readFileSync("mise.toml", "utf-8"))?.[1];
  expect(pinned).toBeDefined();
  expect(readFileSync(".node-version", "utf-8").trim()).toBe(pinned);
});
