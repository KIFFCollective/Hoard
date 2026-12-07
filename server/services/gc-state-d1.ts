// The D1 side of gc-state.ts: gc_repo_state rows through Void's `db` (Drizzle). Every write
// is one INSERT ... ON CONFLICT DO UPDATE statement, so it is atomic and needs no read
// first (gc-scale.md, section 4, "One row, two writers").
//
// Not unit tested: the tests use a fake GcStateStore. The statements are small on purpose.

import { db, sql } from "void/db";
import { gcRepoState } from "../../db/schema.ts";
import type { GcRepoState, GcStateStore, RepoResult } from "./gc-state.ts";

export const d1GcStateStore: GcStateStore = {
  async loadAll(): Promise<GcRepoState[]> {
    return db.select().from(gcRepoState);
  },

  async markStarted(namespace, repo, at) {
    const startedAt = at.toISOString();
    await db
      .insert(gcRepoState)
      .values({ namespace, repo, lastResult: "running", startedAt })
      .onConflictDoUpdate({
        target: [gcRepoState.namespace, gcRepoState.repo],
        set: { lastResult: "running", startedAt },
      });
  },

  async record(namespace, repo, outcome: RepoResult) {
    const target = [gcRepoState.namespace, gcRepoState.repo];
    if (outcome.result === "failed") {
      await db
        .insert(gcRepoState)
        .values({ namespace, repo, lastResult: "failed", failures: 1 })
        .onConflictDoUpdate({
          target,
          set: { lastResult: "failed", failures: sql`${gcRepoState.failures} + 1` },
        });
      return;
    }
    if (outcome.result === "reported") {
      await db
        .insert(gcRepoState)
        .values({ namespace, repo, lastResult: "reported", failures: 0 })
        .onConflictDoUpdate({ target, set: { lastResult: "reported", failures: 0 } });
      return;
    }
    const lastMarkedAt = outcome.markedAt.toISOString();
    const revisitAt = outcome.revisitAt?.toISOString() ?? null;
    await db
      .insert(gcRepoState)
      .values({ namespace, repo, lastMarkedAt, lastResult: outcome.result, revisitAt, failures: 0 })
      .onConflictDoUpdate({
        target,
        set: {
          lastMarkedAt,
          lastResult: outcome.result,
          revisitAt,
          failures: 0,
          // An upload marker that fell due before this mark is covered by it. A later one
          // (an upload during or after the mark) stays for the next run.
          uploadDueAt: sql`CASE WHEN ${gcRepoState.uploadDueAt} <= ${lastMarkedAt} THEN NULL ELSE ${gcRepoState.uploadDueAt} END`,
        },
      });
  },
};
