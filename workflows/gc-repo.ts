// One repo's garbage collection, started by the weekly planner (crons/gc.ts). The logic is
// in server/services/gc-run.ts; this file only connects it to Cloudflare. How many
// instances run at once is set in void.config.ts (`cloudflare.workflows`, concurrency).
import { env } from "void/env";
import { defineWorkflow } from "void/workflows";
import { z } from "zod";
import { isValidNamespace, isValidRepoName } from "../server/names.ts";
import { ArtifactsApiError, getRepo, mintToken } from "../server/services/artifacts-api.ts";
import { refsHash, sweepRepo } from "../server/services/gc.ts";
import { GRACE_MS } from "../server/services/gc-policy.ts";
import {
  MARK_TIMEOUT_MS,
  READ_TOKEN_TTL_SECONDS,
  runGcRepo,
  STEP_SWEEP_MS,
  type StepLike,
} from "../server/services/gc-run.ts";
import { d1GcStateStore } from "../server/services/gc-state-d1.ts";
import { putJson } from "../server/services/presign.ts";
import { gcSettings } from "../server/settings.ts";

// Instances can also be created by hand in the dashboard or through the REST API, so the
// params are checked before any of them reaches a URL, a key or a container.
const params = z.object({
  run: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  namespace: z.string().refine(isValidNamespace),
  repo: z.string().refine(isValidRepoName),
  orphan: z.boolean(),
});

export default defineWorkflow({
  params,
  async run({ payload }, step) {
    const settings = gcSettings();
    const remoteUrl = (namespace: string, repo: string) =>
      `https://${settings.api.accountId}.artifacts.cloudflare.net/git/${namespace}/${repo}.git`;
    return runGcRepo(
      {
        // Read at run time, so a queued instance follows the mode that is deployed now.
        // Anything but exactly "sweep" is a dry run.
        mode: env.GC_MODE === "sweep" ? "sweep" : "report",
        repoExists: async (namespace, repo) => {
          try {
            await getRepo(settings.api, namespace, repo);
            return true;
          } catch (error) {
            if (error instanceof ArtifactsApiError && error.status === 404) return false;
            throw error;
          }
        },
        mintReadToken: async (namespace, repo) =>
          (await mintToken(settings.api, namespace, repo, "read", READ_TOKEN_TTL_SECONDS))
            .plaintext,
        refsHash: (namespace, repo, token) => refsHash(remoteUrl(namespace, repo), token),
        remoteUrl,
        sweep: (namespace, repo, referenced, mode, markedAt) =>
          sweepRepo(settings.r2, namespace, repo, referenced, {
            mode,
            graceMs: GRACE_MS,
            markedAt,
            maxSweepMs: STEP_SWEEP_MS,
          }),
        // The container needs internet to reach the Artifacts Git endpoint; Void's sandbox
        // API cannot limit it to that host (FINDINGS R8, question 8, approved by the
        // maintainer). If the Worker dies before destroying it, the inactivity timeout (the
        // mark timeout plus a margin) stops an orphaned container soon.
        getSandbox: async (id) => {
          const { getSandbox } = await import("void/sandbox");
          return getSandbox(id, {
            enableInternet: true,
            inactivityTimeoutMs: MARK_TIMEOUT_MS + 2 * 60 * 1000,
          });
        },
        now: () => new Date(),
        putReport: (key, value) => putJson(settings.r2, key, value),
        state: d1GcStateStore,
      },
      payload,
      step as unknown as StepLike,
    );
  },
});
