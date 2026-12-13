// hoard's D1 database (first used by garbage collection at scale, docs/roadmap/gc-scale.md,
// section 4). Migrations under db/migrations/ come from `void db generate`; `void deploy`
// creates the database and applies them.
import { integer, primaryKey, sqliteTable, text } from "void/schema-d1";

// One row per repo that garbage collection has seen. Times are ISO 8601 strings (UTC), so
// they sort and compare as text. Nothing in this table can make GC delete more: a lost or
// wrong value only delays collection, and the 30 day full pass still runs.
export const gcRepoState = sqliteTable(
  "gc_repo_state",
  {
    namespace: text("namespace").notNull(),
    repo: text("repo").notNull(),
    // The last mark that fed a sweep (sweep mode only).
    lastMarkedAt: text("last_marked_at"),
    // marked | orphan | failed | running
    lastResult: text("last_result"),
    // When the last attempt started, for the overlap check.
    startedAt: text("started_at"),
    // The oldest young unreferenced object's LastModified plus the grace.
    revisitAt: text("revisit_at"),
    // The first unswept upload plus the grace (set by the LFS batch route, step 4).
    uploadDueAt: text("upload_due_at"),
    // SHA-256 of the ref advertisement from before the last mark that fed a sweep.
    refsHash: text("refs_hash"),
    // Failed attempts in a row; reset by a success.
    failures: integer("failures").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.namespace, table.repo] })],
);
