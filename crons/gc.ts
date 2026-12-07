import { defineScheduled } from "void";
import { env } from "void/env";
import { mintToken } from "../server/services/artifacts-api.ts";
import { GRACE_MS } from "../server/services/gc-policy.ts";
import {
  LAST_REPORT_KEY,
  MARK_TIMEOUT_MS,
  runGc,
  READ_TOKEN_TTL_SECONDS,
} from "../server/services/gc-run.ts";
import { discoverRepos, sweepRepo } from "../server/services/gc.ts";
import { d1GcStateStore } from "../server/services/gc-state-d1.ts";
import { putJson } from "../server/services/presign.ts";
import { gcSettings } from "../server/settings.ts";

// Weekly garbage collection (B9), Sundays at 03:00 UTC. What it does with the garbage is
// GC_MODE: "report" (the default) only logs candidates, "sweep" moves them to .trash/.
// Cloudflare numbers weekdays 1 to 7 from Sunday and refuses "0", so the day is named.
export const cron = "0 3 * * SUN";

export default defineScheduled(async () => {
  const settings = gcSettings();
  await runGc({
    // Anything but exactly "sweep" is a dry run.
    mode: env.GC_MODE === "sweep" ? "sweep" : "report",
    discover: () => discoverRepos(settings.r2, settings.api),
    mintReadToken: async (namespace, repo) =>
      (await mintToken(settings.api, namespace, repo, "read", READ_TOKEN_TTL_SECONDS)).plaintext,
    remoteUrl: (namespace, repo) =>
      `https://${settings.api.accountId}.artifacts.cloudflare.net/git/${namespace}/${repo}.git`,
    sweep: (namespace, repo, referenced, mode, markedAt) =>
      sweepRepo(settings.r2, namespace, repo, referenced, { mode, graceMs: GRACE_MS, markedAt }),
    // The container needs internet to reach the Artifacts Git endpoint; Void's sandbox API
    // cannot limit it to that host (FINDINGS R8, question 8, approved by the maintainer).
    // A new ID per repo and run, so every repo gets a fresh container (gc-scale.md 6.2).
    // The run destroys each one; if the Worker dies first, the inactivity timeout (the mark
    // timeout plus a margin) stops an orphaned container soon.
    getSandbox: async (id) => {
      const { getSandbox } = await import("void/sandbox");
      return getSandbox(id, {
        enableInternet: true,
        inactivityTimeoutMs: MARK_TIMEOUT_MS + 2 * 60 * 1000,
      });
    },
    now: () => new Date(),
    saveReport: (report) => putJson(settings.r2, LAST_REPORT_KEY, report),
    state: d1GcStateStore,
  });
});
