import { defineConfig } from "void/config";

export default defineConfig({
  worker: {
    compatibility_date: "2026-11-01",
  },

  // No `cloudflare` block yet. Nothing is deployed, so there are no dashboard-managed
  // routes or visibility settings for Void to match. An R2 binding for a throwaway
  // `lfsx-test-` bucket is added in R4 (docs/roadmap/v1.md).
});
