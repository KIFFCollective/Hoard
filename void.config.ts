import { defineConfig } from "void/config";

export default defineConfig({
  worker: {
    compatibility_date: "2026-11-01",
  },

  cloudflare: {
    // How the Worker is reached. Without `workers_dev: true` the first deploy left the
    // workers.dev URL off (Cloudflare error 1042). Version preview URLs are not needed.
    // Change these here, never in the dashboard, so Void's record matches Cloudflare.
    workers_dev: true,
    preview_urls: false,
    routes: [],
    // An R2 binding for a throwaway `lfsx-test-` bucket is added in R4.
  },
});
