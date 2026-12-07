import { defineConfig } from "void/config";

// Local development (`pnpm run dev`) leaves the garbage collection container out. Cloudflare's
// dev server cannot run containers on Windows and needs Docker everywhere else, and Void
// turns the container on as soon as a scanned file imports `void/sandbox` (FINDINGS B9).
// Schedules do not fire in dev anyway, and the cron's logic is covered by unit tests with a
// fake sandbox. Builds and deploys always include it.
const isDevServer = process.argv.includes("dev") || process.env.npm_lifecycle_event === "dev";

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
  },

  ...(isDevServer
    ? { inference: { scanDirs: ["routes", "middleware", "src"] } }
    : {
        // The weekly garbage collection run (crons/gc.ts) starts this container to run git
        // and git-lfs. The image is built from sandbox/Dockerfile and pushed once per change
        // with `wrangler containers push` (README, "Garbage collection"), so a normal
        // deploy builds nothing and needs no Docker. A registry reference must be pinned by
        // digest. `basic` is 1 GiB of memory and 4 GB of disk, enough for a mirror clone of
        // pointer files (Artifacts repos are capped at 1 GB).
        sandbox: {
          // Container application names are unique per Cloudflare account, and Void's
          // default (`void-sandbox-v1`) is already taken by another KIFF Worker on this
          // account (paparazzi). Sharing it would let one deploy replace the other's
          // container (FINDINGS B9, deploy).
          containerName: "hoard-gc-sandbox",
          image:
            "registry.cloudflare.com/2410c4a296b515d5b4d9084926ecc4f2/hoard-gc@sha256:b1f611da838ecc8b3f8b9492f7423fb1511e3ee3e4299ef08b742122506413ea",
          instanceType: "basic" as const,
        },
      }),
});
