// The D1 side of gc-state.ts: gc_repo_state rows through Void's `db` (Drizzle). Every write
// is one INSERT ... ON CONFLICT DO UPDATE statement, so it is atomic and needs no read
// first (gc-scale.md, section 4, "One row, two writers").
//
// The store is not unit tested: the tests use a fake GcStateStore. The statements are small
// on purpose. The upload marker runs against SQLite in test/gc-upload-marker.test.ts,
// because keeping the earliest value is SQL's job.

import { and, db, eq, sql } from "void/db";
import { gcRepoState } from "../../db/schema.ts";
import type { GcRepoState, GcStateStore, RepoResult, WriteUploadDue } from "./gc-state.ts";

// The LFS batch route's one write. `database` is a parameter so the test can pass its own.
export function uploadDueWriter(database: typeof db): WriteUploadDue {
  return async (namespace, repo, dueAt) => {
    await database
      .insert(gcRepoState)
      .values({ namespace, repo, uploadDueAt: dueAt.toISOString() })
      .onConflictDoUpdate({
        target: [gcRepoState.namespace, gcRepoState.repo],
        // Keep the earliest due time, so a busy repo cannot push its own mark back forever.
        set: {
          uploadDueAt: sql`MIN(COALESCE(${gcRepoState.uploadDueAt}, excluded.upload_due_at), excluded.upload_due_at)`,
        },
      });
  };
}

export const d1GcStateStore: GcStateStore = {
  async loadAll(): Promise<GcRepoState[]> {
    return db.select().from(gcRepoState);
  },

  async load(namespace, repo) {
    const rows = await db
      .select()
      .from(gcRepoState)
      .where(and(eq(gcRepoState.namespace, namespace), eq(gcRepoState.repo, repo)));
    return rows[0];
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
    const refsHash = outcome.refsHash;
    await db
      .insert(gcRepoState)
      .values({
        namespace,
        repo,
        lastMarkedAt,
        lastResult: outcome.result,
        revisitAt,
        refsHash,
        failures: 0,
      })
      .onConflictDoUpdate({
        target,
        set: {
          lastMarkedAt,
          lastResult: outcome.result,
          revisitAt,
          refsHash,
          failures: 0,
          // An upload marker that fell due before this mark is covered by it. A later one
          // (an upload during or after the mark) stays for the next run.
          uploadDueAt: sql`CASE WHEN ${gcRepoState.uploadDueAt} <= ${lastMarkedAt} THEN NULL ELSE ${gcRepoState.uploadDueAt} END`,
        },
      });
  },
};
