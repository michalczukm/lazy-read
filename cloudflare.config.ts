import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "lazy-read",
    entrypoint: "./server/index.ts",
    compatibilityDate: "2026-12-10",
    compatibilityFlags: ["nodejs_compat"],
    assets: { runWorkerFirst: ["/api/*"] },
    env: {
      DB: bindings.d1(
        mode === "development"
          ? { id: "00000000-0000-4000-8000-000000000001" }
          : { name: "lazy-read" },
      ),
      MEDIA: bindings.r2({ name: "lazy-read-media" }),
      OWNER_PASSWORD: bindings.secret(),
      LIMITER: bindings.rateLimit({ namespace: "1001", simple: { limit: 5, period: 60 } }),
    },
  },
}));
