import { env } from "void/env";
import { defineScheduled } from "void";
import { discoverRepos } from "../server/services/gc.ts";
import { planAndStart } from "../server/services/gc-plan.ts";
import { d1GcStateStore } from "../server/services/gc-state-d1.ts";
import { putJson } from "../server/services/presign.ts";
import { gcSettings } from "../server/settings.ts";
import GcRepo from "../workflows/gc-repo.ts";

// Weekly garbage collection of LFS objects (B9, docs/roadmap/gc-scale.md), Sundays at
// 03:00 UTC. It only plans: it starts one Workflow instance per repo (workflows/gc-repo.ts),
// which does the work. Operators who run `void deploy` see it under "crons"; `void project
// logs` shows the lines. Cloudflare numbers weekdays 1 to 7 from Sunday and refuses "0",
// so the day is named.
export const cron = "0 3 * * SUN";

export default defineScheduled(async () => {
  const settings = gcSettings();
  await planAndStart({
    mode: env.GC_MODE === "sweep" ? "sweep" : "report",
    discover: () => discoverRepos(settings.r2, settings.api),
    loadStates: () => d1GcStateStore.loadAll(),
    createBatch: (options) => GcRepo.createBatch(options),
    putReport: (key, value) => putJson(settings.r2, key, value),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
});
