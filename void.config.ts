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
    // The maintainer's account, pinned so that every machine and CI deploys to the same
    // place. It is an identifier, not a secret. Deploying your own copy? Use yours.
    account_id: "2410c4a296b515d5b4d9084926ecc4f2",
    // How the Worker is reached. Without `workers_dev: true` the first deploy left the
    // workers.dev URL off (Cloudflare error 1042). Version preview URLs are not needed.
    // Change these here, never in the dashboard, so Void's record matches Cloudflare.
    workers_dev: true,
    preview_urls: false,
    // The maintainer's public hostname, on a zone in their Cloudflare account. It also
    // serves the landing page at "/". Deploying your own copy? Use a hostname on your own
    // zone, or make this `routes: []` to use the workers.dev address only (README, "Deploy
    // hoard"). workers.dev stays on, so remotes and credentials made on the old host keep
    // working (DECISIONS 2026-12-17).
    routes: [{ pattern: "hoard.kiff.website", custom_domain: true }],
    // The per-repo garbage collection Workflow (workflows/gc-repo.ts). The limit is the
    // only cap on how many containers run at once (FINDINGS R9, V3), and a deploy without
    // it removes it. Finished instances are kept for the account's default retention.
    workflows: [
      {
        binding: "WORKFLOW_GC_REPO",
        class_name: "GcRepoWorkflow",
        name: "hoard-gc-repo",
        concurrency: { limit: 10 },
      },
    ],
  },

  ...(isDevServer
    ? { inference: { scanDirs: ["routes", "middleware", "src"] } }
    : {
        // The garbage collection Workflow (workflows/gc-repo.ts) starts this container to run git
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
            "registry.cloudflare.com/2410c4a296b515d5b4d9084926ecc4f2/hoard-gc@sha256:aeede1e1ddad16fe55856d06cea441eff1777396e29ba24b452fb3a7d8c00dc7",
          instanceType: "basic" as const,
        },
      }),
});
