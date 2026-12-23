import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolve Solid's client (browser) build: the default Node condition picks its server build,
  // whose writes are inert and immediate, unlike the app at runtime.
  resolve: { conditions: ["browser", "development"] },
  ssr: { resolve: { conditions: ["browser", "development"] } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    server: { deps: { inline: [/solid-js/, /@solidjs\//] } },
  },
});
