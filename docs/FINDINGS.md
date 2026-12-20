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

Not done: the `GC_MODE=sweep` step. `GC_MODE` is not set in Infisical `prod:/hoard`
(default `report`), and it reaches the Worker only through `pnpm run deploy`, which needs
a Void login. `void account whoami` reported "Not logged in" in the agent session, so no
deploy was made. A sweep would move one 3 byte object of `test/test` to `.trash/`
(restorable for 30 days) and store both repos' mark time and ref hash. Dashboard cost and
container-hour figures were not read (no dashboard access from the agent).
