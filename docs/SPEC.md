# hoard (working title)

A Cloudflare Worker proxy in front of Cloudflare Artifacts that makes large files work
with plain git. Git traffic goes to Artifacts, and Git LFS traffic goes to R2. Users run
ordinary git commands and never see the split.

Status: v1 released as `v0.1.0` (2026-11-07). Phase 1 research passed the go/no-go gate
G1 (`docs/FINDINGS.md`, G1), scoped to small teams with operator-managed repos and the
conditions listed there. The v2 build milestones in `docs/roadmap/v2.md` are done and
deployed: CI and the cost check (B5), expired-token handling (B6), admin routes for repo
management (B7), fork support (B8) and garbage collection (B9, deployed 2026-12-06 in
report mode). Only P1, a written plan for a custom domain, is still open. Every open
decision in section 8 is settled.

## 1. Goal

The target experience uses only the standard `git` and `git-lfs` clients:

```
git clone https://<proxy-host>/git/<namespace>/cheese.git
cd cheese
# make a bin file
git add cheese.bin
git commit -m "add the wheel"
git push
```

The experience counts as seamless when all of the following hold:

1. There is one remote URL, and the proxy serves both Git and LFS from the same host.
2. The normal flow needs no committed `.lfsconfig` and no `git lfs track`. A seeded
   `.gitattributes` in every repo lists the tracked patterns.
3. The user has one credential, used for both Git and LFS.
4. There are no custom clients, only stock `git` and `git-lfs`.

Allowed one-time setup: git-lfs installed and `git lfs install` run once per machine.
With option A from R5 (per-repo Artifacts tokens), a user with more than one repo also
needs `git config --global credential.https://<proxy-host>.useHttpPath true` once, so
the credential helper keeps one token per repo. Flagged in FINDINGS R5.

Accepted gap: a large file whose extension is not in the seeded pattern list is
committed as a normal blob, and Artifacts rejects it at 32 MiB. Stock git-lfs matches
files by pattern only, never by size.

### 1.1 Vocabulary

Theme words stay in docs. Code uses plain names.

| Doc word    | Code name   | Meaning                                                     |
| ----------- | ----------- | ----------------------------------------------------------- |
| hoard       | `proxy`     | The Worker as a whole                                       |
| passthrough | `gitProxy`  | The part that streams Git smart HTTP to Artifacts           |
| LFS handler | `lfs`       | The part that answers `info/lfs/objects/batch` and `verify` |
| object      | `lfsObject` | One LFS file, stored in R2 under its sha256 oid             |

## 2. Non-goals

- Emulating or reimplementing the Git protocol. Artifacts is already real Git, and
  hoard only supplies the LFS side plus a passthrough.
- A web UI in hoard core. Core has no pages, no Svelte and no client code. The one
  exception is the optional, read-only repository browser under `/browse` (prototype,
  README "Repository browser"): it is separate code in `client/` and `pages/`, never
  writes, and can be removed without touching any API route. The landing page at `/` is
  plain server-rendered HTML, not a Svelte page.
- Multi-tenant billing or user management beyond the chosen token scheme.
- Self-service for untrusted users. The audience is a small trusted team; repo
  management (v2 admin routes) is for the operator only (decided 2026-11-07).
- Per-person credentials across repos (R5 option B). Not planned for v2.
- LFS transfer adapters other than `basic` (so no files over 5 GiB).
- The LFS file locking API.

## 3. Architecture

```
git / git-lfs client
        |
        v
   hoard Worker (one hostname)
        |
        |-- .../info/lfs/objects/batch   -> LFS handler: access check with Artifacts,
        |                                   HEAD in R2, presigned R2 URLs
        |-- .../info/lfs/locks/verify    -> "no locks"
        |-- /admin/repos/...             -> operator repo management (B7, B8): ADMIN_TOKEN,
        |                                   Artifacts REST API, R2 prefix copy and deletion
        |
        `-- everything else (info/refs, git-upload-pack, git-receive-pack)
                                         -> streamed passthrough to Artifacts

   client PUT/GET of LFS bytes goes straight to R2 via the presigned URLs.
   LFS file bytes never pass through the Worker.
```

git-lfs derives its server URL from the Git remote by default, so if the remote is the
proxy, LFS discovery needs no configuration. The client also sends the same credentials
to the LFS routes that it used for Git, because both are on the same host (observed in
R1 against Artifacts directly, and through the deployed proxy in R3).

R2 keys are `<namespace>/<repo>/<oid>`, so objects are isolated per repo. A fork gets
its own copies of its parent's objects (B8); hoard never reads another repo's prefix
when serving a repo.

Fallback if the passthrough fails (R3): a standalone LFS server plus a committed
`.lfsconfig` pointing at it. This loses goals 1 and 2. It is roadmap milestone F1.

### 3.1 Known tradeoff: Git packs pass through the Worker

TECH_STACK 8.3 says never to pass large files through a Worker request body. The
passthrough does pass Git pack data through the Worker. The amount is bounded by the
Artifacts limit of 64 MiB per push. Cloudflare's edge buffers each request body before
the Worker runs, so the Workers request body limit also applies: 100 MB on Free and Pro
plans (checked in R3, where a 60 MiB push passed). LFS file bytes still go directly to
R2. Accepted for the experiment, and accepted again at G1 (FINDINGS G1).

## 4. Stack

Core stack is KIFF Full Stack Cloudflare (`docs/TECH_STACK.md`). Project choices:

- Void native app. Core is `routes/` and `server/` only: no `pages/`, no Svelte, no client
  code. Carve-out, only while the `/browse` prototype stays: its Svelte 5 pages
  (`@void/svelte`, client-only) live in `pages/browse/` and `client/`, and its API in
  `routes/api/artifacts/`. Nothing in core imports them. Deleting those paths and the two
  Svelte dependencies returns hoard to the core stack. Open for the maintainer
  (DECISIONS 2026-12-17).
- D1 only for garbage collection state (`docs/roadmap/gc-scale.md`). The R5 auth decision
  (forward and validate the caller's token) needs no database.
- R2 for LFS objects. Presigned URLs are signed with `aws4fetch` against the S3 API
  domain, because R2 presigned URLs do not work on custom domains and Void's storage
  guide does not offer presigning (checked in R4). aws4fetch `^1.0.20`.
- Artifacts reached over HTTPS for the passthrough, and through the Artifacts REST API
  with a Cloudflare API token for repo management (D9). The Workers binding is not used,
  because Void cannot deploy it yet.
- Workers Paid plan, because Artifacts requires it. This breaks TECH_STACK principle 8
  (free tier); recorded in `docs/DECISIONS.md`.
- Not taken from the stack template: `zod`, and
  varlock for local values. Local development reads a plain root `.env` that holds real
  R2 and Artifacts credentials (README); production values come from Infisical
  (TECH_STACK module 8.8, DECISIONS 2026-12-03).

Checked in R3: a Void catch-all route passes Git smart HTTP through without changing
headers or bodies, locally and deployed. The first deploy needs
`cloudflare.workers_dev: true` in `void.config.ts`, or the workers.dev URL stays off.

## 5. Facts

Raw evidence lives in `docs/FINDINGS.md`. Sources live in `docs/REFERENCES.md`.

### 5.1 Observed (R0 and R1, 2026-11-06, git 2.53.0.windows.1, git-lfs 3.7.1)

- Remote shape: `https://<account>.artifacts.cloudflare.net/git/<namespace>/<repo>.git`.
- Git smart HTTP to Artifacts works with a bearer token sent through
  `git -c http.extraHeader="Authorization: Bearer <token>"`. Through hoard the header
  must be scoped to the proxy URL (`http.<proxy-url>/.extraHeader`), because git-lfs
  otherwise also sends it to the presigned R2 URLs, and R2 rejects those uploads (R4).
  A credential helper avoids the problem and is the recommended setup.
- The token looks like `art_v2_x_<token>?expires=<unix time>`. Tokens are repo-scoped,
  `read` or `write`, with a TTL from 60 seconds to 1 year (default 24 hours, which is
  what the namespace's "initial token" got). The `?expires=` suffix is only a label;
  Artifacts enforces expiry itself. Expired tokens get 403, not 401 (R5). hoard
  answers a token with a past label 401 itself, so git asks for a new one (B6).
- `POST /git/<ns>/<repo>.git/info/lfs/objects/batch` on the Artifacts host returned a
  bare 404 with an empty `text/plain` body. Artifacts does not serve LFS routes.
- git-lfs built the LFS URL by appending `/info/lfs` to the Git remote path, and sent
  the same `Authorization` header it used for Git.
- When the LFS pre-push hook fails, the whole push aborts before any Git objects are sent.
- git-lfs checks `.lfsconfig` in the index and in HEAD before choosing an endpoint.

### 5.2 From docs (VERIFY against live docs before relying on them)

- Artifacts limits (checked against the live limits page 2026-11-07): 32 MiB per file
  (already-compressed files may be rejected slightly below), 64 MiB per push, 50,000
  objects per push, 1 MiB of ref updates per push, 100,000 entries per folder, 1 GB per
  repo for repos created on or after 2026-09-29 (10 GB for older), 1 TB per account
  (can be raised), 2,000 Git requests per 10 seconds per repo, and 2,000 control-plane
  requests per 10 seconds per namespace. R2 probes the per-file and per-push limits.
- Artifacts needs the Workers Paid plan. The pricing page (updated 2026-10-28, read
  2026-11-07) says billing begins 2026-11-12: 10,000 operations per month included, then
  $0.15 per 1,000; 1 GB-month included, then $0.50 per GB-month. Cost estimates in
  FINDINGS G1.
- Artifacts has a Workers binding (create, fork, import, list, get repo handle,
  `createToken("read" or "write", ttlSeconds)`), a REST API, and the Git protocol over
  HTTPS. It emits events (`pushed`, `cloned`, `fetched`, repo lifecycle) to Queues.
- R2 presigned URLs support GET, HEAD, PUT and DELETE, with expiry up to 7 days, on the
  S3 API domain only (`<account>.r2.cloudflarestorage.com`). Single PUT max is 5 GiB.
  Multipart max is 5 TiB, with a 5 MiB minimum part, at most 10,000 parts, and all
  non-final parts the same size.
- Workers request bodies cap at 100 MB on Free and Pro, 200 MB on Business, set by the
  domain's plan (Workers limits page, read 2026-11-06).

### 5.3 Git LFS (VERIFY against github.com/git-lfs/git-lfs/tree/main/docs)

- A pointer file has a `version` line, an `oid sha256:<hex>` line and a `size` line.
  Git stores it as an ordinary blob of about 130 bytes.
- Batch request: `POST <lfs-url>/objects/batch` with content type
  `application/vnd.git-lfs+json`, and a body with `operation`, `transfers`, `objects`
  (oid, size), `ref` and `hash_algo`.
- Batch response: `transfer: "basic"` and per-object `actions` (`upload`, `download`,
  optional `verify`), each with `href`, `header` and `expires_in`. An upload object with
  no `actions` means the server already has it.
- Basic transfer: the client PUTs raw bytes to the upload href and GETs from the
  download href. After a successful upload it POSTs `{oid, size}` to the verify href.
- Discovery order: `lfs.url`, then `remote.<name>.lfsurl`, then the Git remote URL plus
  `/info/lfs`. Git config overrides `.lfsconfig`, and `.lfsconfig` is only read from the
  checkout.
- Stock basic transfer is one PUT per object, so the practical ceiling is 5 GiB per
  file. Larger files need a custom transfer agent.
- LFS has no server-side garbage collection.

### 5.4 Prior art (found by search; code not reviewed, licenses not checked)

Listed in `docs/REFERENCES.md`. All are standalone LFS servers that need a committed
`.lfsconfig`. No project pairing LFS with Artifacts was found, which does not prove that
none exists.

## 6. LFS handler rules (for Phase 2)

- Authenticate every batch and verify call. On failure return 401 with an LFS-shaped
  JSON error.
- Validate oids strictly (64 lowercase hex characters) and sizes (non-negative
  integers). Never use a client oid for pathing before validation.
- Validate namespace and repo names against the Artifacts naming rules (letter or digit
  first, then letters, digits, `.`, `_`, `-`; namespaces 2 to 63 characters; repo names
  capped at 100 by hoard) so keys cannot be abused. Implemented in `server/names.ts`.
- Upload: if the key exists in R2 with a matching size and is under 13 days old, return
  no actions. Otherwise return `upload` (a presigned PUT with the signed SHA-256
  checksum). There is no `verify` action, because R2 enforces the checksum (DECISIONS
  2026-11-07). The 13 day limit lets garbage collection's 14 day grace hold (B9).
- Download: if the key is missing, return a per-object error with code 404. Otherwise
  return `download` (presigned GET).
- Presigned URLs expire after 15 minutes (`expires_in: 900`), chosen in R4.
- Sign only the `host` header on presigned URLs. git-lfs sends its own `Content-Type`
  (`application/octet-stream`) on the PUT, and an unsigned header cannot break the
  upload (confirmed in R4).
- Mark each object `authenticated: true`, so git-lfs does not look for credentials for
  the R2 URLs.
- Answer a missing `Authorization` header with 401 and `LFS-Authenticate: Basic`, so
  git-lfs runs its credential helper and retries (R3).
- Answer a token whose `?expires=` label is in the past with 401 (`LFS-Authenticate` on
  LFS routes, `WWW-Authenticate` on Git routes) without calling Artifacts (B6). The label
  only chooses 401 over 403; it never allows a request.
- Respond with content type `application/vnd.git-lfs+json`.

## 7. Working principles (for coding agents)

These add to `AGENTS.md` and TECH_STACK section 2.

- TypeScript, strict, on Cloudflare Workers. Simple code that reads like a tutorial. No
  buzzword patterns, no lock-free or concurrency tricks.
- Minimal dependencies. `aws4fetch` for presigning is accepted. Justify anything else
  and ask first.
- When simplicity and correctness conflict, stop and flag it. During research, flag it
  in `docs/FINDINGS.md`. During the build, flag it in a code comment, in
  `docs/DECISIONS.md` and in the reply.
- Do not guess about Cloudflare, Git or LFS behavior. Test it or read the docs, and
  record the evidence in `docs/FINDINGS.md`.
- Never print tokens or secrets in logs, commits or docs. Redact `Authorization`
  headers and `?expires=` suffixes in saved evidence.
- Ask before creating any paid or persistent Cloudflare resource, and before any
  deploy. Prefix throwaway resources `lfsx-test-` and list them in `docs/FINDINGS.md`
  with removal commands.
- Treat third-party code as untrusted. Read it before running or copying any of it, and
  check its license first. (Completed on 2026-11-06 after the source draft was cut off;
  confirmed by the maintainer 2026-11-07.)
- Avoid em dashes in all prose.

## 8. Open decisions

All nine decisions below are settled. The "Settled by" column names the milestone, and
`docs/DECISIONS.md` has the reasoning.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Settled by |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | Can a Void route stream Artifacts Git smart HTTP without breaking Git? Yes (R3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | R3         |
| D2  | LFS auth: forward and validate the Artifacts token, or mint tokens in the Worker. Decided: forward and validate (option A), 2026-11-07.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | R5         |
| D3  | How a user gets one long-lived credential. Decided: one token per repo, minted by the operator, up to a year (R5, B7 token routes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | R5         |
| D4  | How new repos get the seeded `.gitattributes`. Decided: operator script (R6), then forks of a per-namespace `template` repo through `POST /admin/repos` (B7); the template is optional since 2026-12-06 and a namespace without one gets blank repos. The namespace itself must exist; an operator creates it (README).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | R6, B7     |
| D5  | Garbage collection. Decided 2026-12-05: mark and sweep plus orphan sweep over all refs and their reachable history, 14 day grace, upload batch re-uploads objects older than 13 days, move to `.trash/` (also on repo delete) with a 30 day R2 lifecycle rule, `GC_TOKEN` for the GC routes, weekly run on Cloudflare only (recommended: Void cron job plus a Sandbox container running git-lfs). Built in B9 (FINDINGS B9): Void cron plus Sandbox with `enableInternet: true`, weekly, `GC_MODE` (default `report`). Scheduling (gc-scale.md, step 5, 2026-12-12): a weekly planner starts one Workflow instance per repo, at most 10 at once; an instance skips a repo that the D1 table `gc_repo_state` does not call due and whose ref advertisement hash is unchanged, else marks it in a fresh sandbox | R8 (v2)    |
| D6  | Admin authentication for `/admin/` routes. Decided: one `ADMIN_TOKEN` secret (32+ characters), Bearer, constant-time compare (B7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | B7 (v2)    |
| D7  | Fork support. Decided: copy objects to the fork (fork route, and copy-from-parent for forks made elsewhere); no parent lookup (B8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | R7, B8     |
| D8  | Cache successful access checks briefly? Decided: no, `info/refs` checks produce no Artifacts events (FINDINGS B5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | B5 (v2)    |
| D9  | Repo management. Decided: the REST API with a Cloudflare API token, because Void 1.6.2 to 1.13.0 cannot deploy the binding (FINDINGS R7). Revisit if Void adds it (TODO)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | R7 (v2)    |

## 9. Acceptance criteria for the experiment

- A 50 MB binary round-trips through push, fresh clone and `git lfs pull` with
  identical checksums, using one proxy remote URL, an Artifacts repo for the pointer and
  R2 for the bytes.
- No LFS file bytes pass through the Worker (presigned URLs only).
- The Artifacts repo stays small, because it contains pointer files only.
- `docs/FINDINGS.md` records every assumption that turned out to be wrong.
