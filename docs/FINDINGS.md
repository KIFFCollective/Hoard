# Findings

Live log for new research evidence and throwaway resources. Add new entries at the bottom.

The research log of the closed v1 and v2 milestones, including the G1 GO conditions and the
throwaway resources table with removal commands, is in [archive/FINDINGS.md](archive/FINDINGS.md).
Keep it as evidence and do not add to it.

## Throwaway resources

Prefix every new throwaway resource `lfsx-test-` and list it here with its removal command.

None open.

## Entries

### Step 6, first planner run (2026-12-20, report mode)

Read-only checks (wrangler, D1 `hoard-db`, R2 `.gc/runs/2026-12-20/`):

| Measure                 | Result                                                                        |
| ----------------------- | ----------------------------------------------------------------------------- |
| Planner                 | `plan.json`: 2 repos, 2 due, 2 started, none skipped or failed to start       |
| Instances               | 2 `hoard-gc-repo` instances, both `complete`; 15 s and 19 s from start to end |
| Containers              | 2 sandboxes, one per repo, each inside those 15 to 19 s                       |
| `test/test`             | listed 11, referenced 10, young 0, candidates 1 (3 bytes), moved 0            |
| `test/lfsx-test-seed`   | listed 3, referenced 2, young 1, candidates 0, moved 0                        |
| Deletions vs candidates | 0 moved of 1 candidate (report mode)                                          |

Null `last_marked_at` and `refs_hash` after a report-mode run are intended, not a bug.
A report-mode run records `{ result: "reported" }` only: `last_marked_at` means "the last
mark that fed a sweep", and the ref hash is stored with a sweep's mark (SPEC D5,
`gc-state.ts`, `gc-run.ts`). So both repos stay due ("new") until a sweep-mode run.
`upload_due_at` is set only for `test/lfsx-test-seed` because only it had an upload
through the LFS batch route (2026-12-13 plus the 14 day grace, 2026-12-27); `test/test`
had none.

First sweep run (2026-12-20, `GC_MODE=sweep`, `test/test` only):

- `GC_MODE=sweep` set in Infisical `prod:/hoard`, then `pnpm run deploy` (the sandbox image
  digests were already pinned). The Worker deployed and D1 migrations were up to date.
- One hand-started instance (`hand-sweep-test-test-1`, params for `test/test`) completed in
  16 s (2 s check, 14 s mark and sweep). Report: listed 11, referenced 10, young 0,
  candidates 1 (3 bytes), moved 1, no failure.
- State after: `last_marked_at` and the ref hash set, `last_result` `marked`, `failures` 0.
  `test/lfsx-test-seed` was not started and stays `reported` (due as "new").
- The 3 byte object was under `.trash/test/test/<oid>` and gone from `test/test/<oid>`.
  `scripts/gc.ts --restore` copied it back (`restored` 1, `missing` 0); the live object is
  3 bytes again. The restored copy has a fresh LastModified, so it is young for 14 days.
- Deletions versus candidates: 1 moved of 1 candidate, 0 deleted outright (the trash copy
  stays 30 days).
- Dashboard cost and container-hour figures were not read: the agent has no dashboard
  access (the Cloudflare connector is not authorised). Two 15 to 19 s sandboxes a week is
  the only container use so far, far below the section 5 estimate.
