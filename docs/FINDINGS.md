# Findings

Running log of research results with raw evidence. One section per milestone from
`docs/roadmap/v1.md` and `docs/roadmap/v2.md`, newest at the bottom. Quote commands,
HTTP status codes and response bodies. Redact `Authorization` headers, tokens and
`?expires=` suffixes.

## Index

The sections below appear in the order they were written, so the milestone numbers
are not in order. Each line gives the outcome.

| Section            | Outcome                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| R0                 | A plain Artifacts repo works with stock git, and tokens work as Bearer or Basic auth.              |
| R1                 | Artifacts has no LFS server, so `info/lfs/objects/batch` answers 404.                              |
| R3                 | A Void route passes Git smart HTTP through to Artifacts unchanged, locally and deployed (SPEC D1). |
| R4                 | git-lfs works with presigned R2 URLs signed by `aws4fetch`.                                        |
| R5                 | Auth option A: forward the caller's Artifacts token and check it against Artifacts (SPEC D2).      |
| R2                 | Artifacts limits: 32 MiB per object and 64 MiB per push.                                           |
| R6                 | New repos get a seeded `.gitattributes` from an operator script (SPEC D4).                         |
| G1                 | GO for Phase 2, for small teams with operator-managed repos.                                       |
| B1, B2             | R2 enforces the signed checksum; the LFS handler and the integration test pass.                    |
| B5                 | hoard's access checks produce no Artifacts usage events, so no cache is needed (SPEC D8).          |
| B6                 | Expired tokens get 401, so git asks for a new token.                                               |
| R7                 | The Artifacts binding works locally, but Void cannot deploy it, so hoard uses the REST API (D9).   |
| B7                 | Admin routes for repos and tokens, tested locally and deployed.                                    |
| B8                 | Forks get copies of their parent's LFS objects (SPEC D7).                                          |
| R8                 | Garbage collection design: mark and sweep, 14 day grace, `.trash/` for 30 days (SPEC D5).          |
| B9                 | Garbage collection built and deployed 2026-12-06 in report mode.                                   |
| R9                 | GC at scale spike: `last_push_at` is never set; a ref advertisement hash detects pushes instead.   |
| Template optional  | Blank repos through `POST /admin/repos`; a global `core.hooksPath` stops git-lfs uploads.          |
| Unknown namespaces | `GET namespace` checks existence (one `namespace_get` event); `POST /namespaces` creates one.      |

## Throwaway resources

Everything created for the experiment, so it can be deleted. Prefix `lfsx-test-`.

| Resource                   | Kind                                                                                                                                                                                                                                                                                                                                                                            | Created    | Removal command                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hoard`                    | Worker on `hoard.<subdomain>.workers.dev`, with secrets `ACCOUNT_ID`, `R2_LFS_BUCKET`, `R2_ACCESS_KEY`, `R2_SECRET_ACCESS_KEY`; R3 and R4 spike code                                                                                                                                                                                                                            | 2026-11-06 | `npx void project delete` (check the docs first). Not prefixed `lfsx-test-`, because it is the project Worker.                                            |
| `test/hoard-trial-express` | Artifacts repo imported 2026-12-17 from `https://github.com/expressjs/express.git` (MIT, full history, 6186 commits, one branch `master`, no tags) for the `/browse` real-account trial. Delete: `curl -X DELETE -H "Authorization: Bearer $ARTIFACTS_API_TOKEN" https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/artifacts/namespaces/test/repos/hoard-trial-express` |
| `test/test`                | Artifacts repo (namespace `test`, repo `test`), holds R2 to R5 test data, about 100 MiB                                                                                                                                                                                                                                                                                         | 2026-11-06 | TODO: record command. Name predates the `lfsx-test-` prefix rule.                                                                                         |
| `lfsx-test`                | R2 bucket (created by the maintainer), holds R4 and R6 objects under `test/<repo>/<oid>`, about 216 MB                                                                                                                                                                                                                                                                          | 2026-11-06 | Empty it, then `npx wrangler r2 bucket delete lfsx-test` (check first).                                                                                   |
| `lfsx-test-seed`           | Artifacts repo (namespace `test`) created by `scripts/create-repo.sh` in R6: seed commit plus two LFS pointers                                                                                                                                                                                                                                                                  | 2026-11-07 | `npx wrangler artifacts repos delete lfsx-test-seed --namespace test`                                                                                     |
| R6 token                   | Write token for `lfsx-test-seed`, 2 days (expires 2026-11-09), in a scratchpad file outside the repo, never printed                                                                                                                                                                                                                                                             | 2026-11-07 | Expires on its own; the scratchpad is temporary.                                                                                                          |
| B1 token                   | Read token for `test/test`, 10 minutes, minted by `scripts/b1-checks.sh`, never printed                                                                                                                                                                                                                                                                                         | 2026-11-07 | Expired on its own.                                                                                                                                       |
| R2 API token               | S3 key pair with access to `lfsx-test` only (403 on other buckets), in `.env` and as Worker secrets                                                                                                                                                                                                                                                                             | 2026-11-06 | Revoke in the dashboard (R2, Manage API tokens), then remove the Worker secrets.                                                                          |
| B5 probe token             | Read token for `test/lfsx-test-seed`, 10 minutes, minted by `scripts/b5-probe.sh`, never printed or stored. The B2 run's repo `lfsx-test-b2-1794058898` was deleted by its script.                                                                                                                                                                                              | 2026-11-07 | Expires on its own.                                                                                                                                       |
| B6 test tokens             | Per B2 run: write (1 hour), read (15 minutes) and read (60 seconds) for its `lfsx-test-b2-*` repo, never printed. Repos `lfsx-test-b2-1794059991` (local run) and `lfsx-test-b2-1794061138` (deployed run) were deleted by the script.                                                                                                                                          | 2026-11-07 | Expire on their own.                                                                                                                                      |
| R7 spike repos             | `lfsx-test-r7-parent`, `-bfork`, `-rfork`, `-p2`, `-f2` in namespace `test`, plus their tokens (24 hour write tokens from create and fork, short read tokens). All repos deleted by the spike; two read tokens revoked.                                                                                                                                                         | 2026-11-07 | Repos already deleted. Remaining tokens died with their repos.                                                                                            |
| `test/template`            | Artifacts repo (namespace `test`): the namespace's template for `POST /admin/repos` (B7), created with `scripts/create-repo.sh template`. Kept on purpose, approved by the maintainer. Its 1 hour write token was written to a scratchpad file and never printed.                                                                                                               | 2026-11-08 | Keep while namespace `test` is in use. Otherwise delete it with the REST API (`DELETE .../artifacts/namespaces/test/repos/template`) or in the dashboard. |
| B7 probe repos             | `lfsx-test-b7-<t>-parent`, `-fork` and `lfsx-test-b7-lag-<t>` (REST probes), the integration runs' `lfsx-test-b2-1794127549`, `lfsx-test-b2-1794127697` (local) and `lfsx-test-b2-1794137514` (deployed; `-1794137329` was refused before creation), all in namespace `test`, and R2 objects under `test/lfsx-test-b7-r2-<t>/`. All deleted by the probes and the admin route.  | 2026-11-08 | Already deleted. Their tokens died with the repos.                                                                                                        |
| R5 test tokens             | Four Artifacts tokens for `test/test` minted by `scripts/r5-tokens.sh`: read 60 s, read 600 s, write 600 s, read 2 days (expires 2026-11-09). Values never printed or stored.                                                                                                                                                                                                   | 2026-11-07 | They expire on their own. To revoke earlier: dashboard (Artifacts, repo, tokens).                                                                         |
| 2026-12-03 runs            | Integration runs after the pnpm and Void 1.12.2 upgrade: `lfsx-test-b2-1796340012` (local) and `lfsx-test-b2-1796346706` (deployed), each with a hoard-made fork, a REST-made fork, their short-lived tokens and R2 objects under their prefixes in `lfsx-test`. All deleted by the script through the admin route.                                                             | 2026-12-03 | Already deleted. Their tokens died with the repos.                                                                                                        |
| B9 test runs               | `lfsx-test-b9-<time>` repos in namespace `test` from `scripts/b9-integration.sh`, with R2 keys under `test/<repo>/` and `.trash/test/<repo>/`. The script deletes the repo and every key it made; checked empty afterwards. Also the registry image `hoard-gc:b9` (digest `sha256:aeede1e1...`) in the account's Cloudflare registry, kept: the weekly run uses it.             | 2026-12-06 | Image: `wrangler containers images delete hoard-gc:b9`. Everything else already deleted.                                                                  |
| Smoke tests                | Post-deploy smoke checks for B8 digest fix and M7 repo tools: health, GC grace enforcement, LFS batch cap, body size limit, token revocation, git proxy, MCP repo tools. All passed (see below).                                                                                                                                                                                | 2026-12-07 | Test repos `smoke-test`, `smoke-test2`, `m7-test` in namespace `test` (can be deleted via admin route).                                                   |
| B9 production              | Kept on purpose (B9 deploy, approved): container application `hoard-gc-sandbox` with Durable Object class `SandboxV1` on the `hoard` Worker, cron `0 3 * * SUN`, Worker secret `GC_TOKEN` (Infisical `prod:/hoard`), and lifecycle rule `trash-expiry` (`.trash/`, 30 days) on bucket `lfsx-test`.                                                                              | 2026-12-06 | Part of hoard. Rule: `wrangler r2 bucket lifecycle remove lfsx-test trash-expiry`.                                                                        |
| `lfsx-test-mcp`            | Artifacts namespace for the MCP integration runs (M5), created 2026-12-06 by `scripts/mcp-integration.ts` with `CREATE_NAMESPACE=1`, approved by the operator. Listed in `AGENT_NAMESPACES`. Each run deletes the repos it makes (`lfsx-test-mcp-<t>-*`) and their tokens go with them.                                                                                         | 2026-12-06 | Keep while agents are tested. Then remove it from `AGENT_NAMESPACES` and delete it (empty) with `DELETE .../artifacts/namespaces/lfsx-test-mcp`.          |
| R9 spike repos             | `lfsx-test-r9-<time>` and `lfsx-test-r9b-<time>` in namespace `test`, from `scripts/r9-last-push.sh` and `scripts/r9-refs-fingerprint.sh`, with their write tokens and one 10 minute read token, never printed. Both scripts delete the repo on exit (HTTP 202 seen for both).                                                                                                  | 2026-12-07 | Already deleted.                                                                                                                                          |
| Step 5 live run            | Three `lfsx-test-step5-1797154526-{a,b,c}` repos in namespace `test` with hand-written `gc_repo_state` rows.                                                                                                                                                                                                                                                                    | 2026-12-13 | Repos and rows checked gone. Their report files under `.gc/runs/` not checked.                                                                            |

## Wrong assumptions

Assumptions from the spec that turned out to be wrong. Required by SPEC 9.

- SPEC 5.1 and R0 described `http.extraHeader` as the way to pass the Artifacts token.
  It works for Git and for the LFS batch call, but git-lfs also sends the header to the
  presigned R2 URLs, and R2 rejects those uploads (R4, T5). The header must be scoped to
  the proxy URL (`http.<proxy-url>/.extraHeader`), or a credential helper used instead.

## R0: Artifacts baseline

Date: 2026-11-06. Partial; open items are in the roadmap.

Remote URL shape:
`https://<account id>.artifacts.cloudflare.net/git/<namespace>/<repo>.git`

Token shape: `art_v2_x_<token>?expires=<unix time>`. The `?expires=` suffix is part of
the token string.

Git push and pull against the repo work with the token as a bearer header:

```
git -c http.extraHeader="Authorization: Bearer $ARTIFACTS_TOKEN" push
```

Token origin (from the maintainer, 2026-11-06): the token is the "initial token" that
Artifacts issued when the namespace was created. No TTL was chosen; it lasts about a
day. So the default lifetime of a namespace's first token is about 24 hours. Whether
tokens minted later (binding `createToken`, REST API) can live longer is an R5 question.

Naming rules (Artifacts limits and namespaces pages, read 2026-11-07): namespace and
repo names start with a letter or digit; the remaining characters may be letters,
digits, `.`, `_` and `-`. Namespace names are 2 to 63 characters. No length limit is
documented for repo names, so hoard caps them at 100 characters itself. Implemented in
`server/names.ts` with tests in `test/names.test.ts`.

### R0 addendum: auth modes (2026-11-06, read-only `git ls-remote` against `test/test`)

- Bearer header (`http.extraHeader="Authorization: Bearer <redacted>"`): lists `HEAD`
  and `refs/heads/main`.
- Basic header with any username and the token as password
  (`Authorization: Basic base64("x:<redacted>")`): same result. So a stock credential
  helper, or userinfo in the URL, can carry the Artifacts token.
- No credentials: `GET /git/test/test.git/info/refs?service=git-upload-pack` returned
  `401` with `WWW-Authenticate: Basic realm="artifacts"`. Stock git prompts on that
  header, so the proxy must pass the 401 and its header through unchanged.
- Local hazard: the system gitconfig (`C:/Program Files/Git/etc/gitconfig`) sets
  `credential.helper=manager`. An unauthenticated `git ls-remote` hung waiting on Git
  Credential Manager even with `-c credential.helper=` and `GIT_TERMINAL_PROMPT=0`.
  Unattended test runs must always supply credentials explicitly.

## R1: LFS against a plain Artifacts remote

Date: 2026-11-06. Client: git 2.53.0.windows.1, git-lfs 3.7.1.

Setup: throwaway repo, `*.bin` tracked, one 156 byte file committed, `git push`
with a valid Artifacts write token and no `.lfsconfig`.

Result: push aborted by the LFS pre-push hook before any Git objects were sent.

Evidence (secrets redacted):

- `GET /git/test/test.git/info/refs?service=git-receive-pack` with
  `Authorization: Bearer <redacted>` returned `200 OK`, content type
  `application/x-git-receive-pack-advertisement`.
- `POST /git/test/test.git/info/lfs/objects/batch` with the same token returned
  `404 Not Found`, content type `text/plain;charset=UTF-8`, empty body.
- Batch request body: `{"operation":"upload","objects":[{"oid":"eb71...","size":156}],
  "transfers":["basic","ssh","lfs-standalone-file"],
  "ref":{"name":"refs/heads/main"},"hash_algo":"sha256"}`
- git-lfs looked for `.lfsconfig` in the index and in HEAD before choosing an endpoint.

Conclusion: Artifacts does not serve the LFS batch route. Auth is not the cause,
since the same token and path prefix were accepted by the Git endpoint moments
earlier. Residual uncertainty: no official doc statement found, only observed behavior.

Notes for later milestones:

- The bearer token's `?expires=` value was roughly a day after the trace, so tokens look
  short lived (unverified, depends on how it was minted). Matters for R5.
- The LFS client sent the Artifacts token to the Artifacts host because the LFS URL
  is derived from the Git remote. For hoard this is the wanted behavior, since the proxy
  is the remote (R3 confirms it through the proxy).

## R3: proxy passthrough (local half)

Date: 2026-11-06. Client: git 2.53.0.windows.1, git-lfs 3.7.1. Server: `vp dev` (Void
1.6.2, local workerd) on `http://localhost:5199`. Upstream: the real Artifacts repo
`test/test`. Code: `routes/git/[...path].ts`, `server/services/git-proxy.ts`, and the
stub `server/services/lfs-stub.ts`. Script: `scripts/r3-smoke.sh`.

Result: everything tested works locally. The deployed run below confirms it, so open
decision D1 is settled: yes, a Void Worker can pass Git smart HTTP through to Artifacts.

Script output (redacted, abridged):

```
-- T1: no credentials through the proxy returns Artifacts' 401
status=401 www-authenticate=Basic realm="artifacts"
-- T2: info/refs through the proxy matches Artifacts directly
direct: Content-Type: application/x-git-upload-pack-advertisement Cache-Control: no-cache
proxy: cache-control: no-cache content-type: application/x-git-upload-pack-advertisement
PASS: info/refs bodies are identical
PASS: clone through the proxy
PASS: push through the proxy
PASS: Artifacts HEAD equals the pushed commit
PASS: fetch
PASS: pull
PASS: shallow clone
-- T6: LFS push through the proxy reaches the stub (bearer header)
trace git-lfs: HTTP: POST http://localhost:5199/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 200
PASS: LFS push with bearer header
-- T7: Artifacts stores the pointer, not the file
pointer for r3-bearer-1794035333.bin (129 bytes):
version https://git-lfs.github.com/spec/v1
oid sha256:47a05feaac187ea4f7ea8ecac9f51f5571a6a7994ad2a1e3f2175e13a35c0705
size 1024
-- T8: credential helper (Basic) for both Git and LFS
trace git-lfs: HTTP: POST http://localhost:5199/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 401
trace git-lfs: creds: git credential fill ("http", "localhost:5199", "")
trace git-lfs: HTTP: POST http://localhost:5199/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 200
PASS: LFS push with credential helper
-- T9: userinfo in the remote URL for both Git and LFS
trace git-lfs: HTTP: POST http://x:<redacted>@localhost:5199/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 200
PASS: LFS push with userinfo URL
```

Server log lines (one of each kind; the credential is shown only as a SHA-256
fingerprint of the whole header value):

```
{"at":"git-proxy","method":"POST","path":"/git/test/test.git/git-receive-pack","auth":"Bearer #350e21ec","requestContentLength":"729","status":200,"responseContentType":"application/x-git-receive-pack-result"}
{"at":"lfs-stub","path":"/git/test/test.git/info/lfs/objects/batch","auth":"Bearer #350e21ec","accept":"application/vnd.git-lfs+json","operation":"upload","objects":["47a05fea... 1024"]}
{"at":"lfs-stub","path":"/git/test/test.git/info/lfs/objects/batch","auth":"none","operation":"upload","objects":["08108750... 1024"]}
{"at":"lfs-stub","path":"/git/test/test.git/info/lfs/objects/batch","auth":"Basic #d00e751d","operation":"upload","objects":["08108750... 1024"]}
{"at":"git-proxy","method":"POST","path":"/git/test/test.git/git-receive-pack","auth":"Bearer #350e21ec","requestTransferEncoding":"chunked","requestContentLength":null,"status":200}
```

What it means:

- One URL, one credential works with stock clients. In each auth mode the Git routes
  and the LFS route saw the same `Authorization` value (same fingerprint): bearer
  through `http.extraHeader`, and Basic through a credential helper or userinfo in the
  URL. The helper and URL modes produced the same Basic value, as expected for
  `x:<token>`.
- With a credential helper, git-lfs first calls the batch route without credentials,
  gets 401 from the stub (`LFS-Authenticate: Basic`), runs `git credential fill`, and
  retries. So the real LFS handler must answer missing credentials with a 401 in the
  same way.
- Git's own requests show the same pattern: `info/refs` first without credentials,
  Artifacts' 401 and `WWW-Authenticate` reach git through the proxy unchanged, then git
  retries with the helper's credentials.
- A 3 MiB push used `Transfer-Encoding: chunked` (git switches above its 1 MiB
  `http.postBuffer`) and went through; Artifacts HEAD matched the pushed commit.
- No request in this run used `Content-Encoding: gzip`, so gzip request bodies are
  still untested. Git compresses `git-upload-pack` requests only when the negotiation is
  large.
- The Artifacts repo holds only the 129 byte pointer for LFS files.
- Every LFS push also sent one request that got `404` just before the batch call. A
  probe shows it is `POST .../info/lfs/locks/verify`, which the proxy does not serve.
  git-lfs carried on and the push succeeded. Open question for B1: answer `locks/verify`
  explicitly so users never see a locking warning.
- Void added nothing visible: no CSRF rejection on POST, response headers came through
  (only header-name case differs, which HTTP ignores), and bodies were byte-identical.

Writes to `test/test` in this run: 5 commits (a 64 byte text file, three 1 KiB `.bin`
files stored as pointers, a `.gitattributes`, and a 4 MiB base64 text file).

## R3: proxy passthrough (deployed half)

Date: 2026-11-06. Same client. Server: the deployed Worker at
`https://hoard.<subdomain>.workers.dev` (Void 1.6.2, compatibility date 2026-11-01, flag
`nodejs_als` added by Void). Logs captured with `void project logs` (live tail).

Result: D1 settled, the passthrough works deployed. All 9 checks in
`scripts/r3-smoke.sh` pass, plus a push of about 60 MiB and gzip request bodies.

Deploy note: the first deploy (run by the maintainer) answered every request with
Cloudflare `error code: 1042`, because `void.config.ts` had no `cloudflare` block and
the workers.dev URL stayed off. Adding `workers_dev: true` and redeploying fixed it.

Script output against the deployed Worker (redacted, abridged):

```
status=401 www-authenticate=Basic realm="artifacts"
direct: Content-Type: application/x-git-upload-pack-advertisement Cache-Control: no-cache
proxy: Content-Type: application/x-git-upload-pack-advertisement Cache-Control: no-cache
PASS: info/refs bodies are identical
PASS: clone through the proxy
PASS: push through the proxy
PASS: Artifacts HEAD equals the pushed commit
PASS: fetch
PASS: pull
PASS: shallow clone
trace git-lfs: HTTP: POST https://hoard.<subdomain>.workers.dev/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 200
PASS: LFS push with bearer header
trace git-lfs: HTTP: 401
trace git-lfs: creds: git credential fill ("https", "hoard.<subdomain>.workers.dev", "")
trace git-lfs: HTTP: 200
PASS: LFS push with credential helper
trace git-lfs: HTTP: POST https://x:<redacted>@hoard.<subdomain>.workers.dev/git/test/test.git/info/lfs/objects/batch
trace git-lfs: HTTP: 200
PASS: LFS push with userinfo URL
```

Push of about 60 MiB (three 20 MiB random `.dat` files as normal Git blobs, so the pack
data passes through the Worker):

```
push exit 0 in 14s
=> Send header: Transfer-Encoding: chunked
PASS: Artifacts HEAD equals pushed commit
```

Worker log for that push:

```
{"at":"git-proxy","method":"POST","path":"/git/test/test.git/git-receive-pack","auth":"Bearer #350e21ec","requestContentEncoding":null,"requestTransferEncoding":null,"requestContentLength":"62934337","status":200}
```

gzip request bodies (protocol v0 fetch from a clone with 300 local commits, so the
negotiation is over git's 1 KiB gzip threshold):

```
      4 => Send header: Content-Encoding: gzip
      7 <= Recv header: HTTP/1.1 200 OK
PASS: fetched the new remote commit
{"at":"git-proxy","method":"POST","path":"/git/test/test.git/git-upload-pack","auth":"Bearer #350e21ec","requestContentEncoding":"gzip","requestContentLength":"3351","status":200}
```

What it means:

- Everything seen locally holds on the deployed Worker: same credential fingerprints for
  Git and LFS in all three auth modes, 401 and `WWW-Authenticate` passed through,
  identical `info/refs` bodies, pointers only in Artifacts.
- Cloudflare's edge buffers the request body before the Worker runs. git sent the
  60 MiB push chunked, but the Worker saw `Content-Length: 62934337` and no
  `Transfer-Encoding`. So the Workers request body limit applies to every push. Per
  https://developers.cloudflare.com/workers/platform/limits/ (read 2026-11-06) it is
  100 MB on Free and Pro, 200 MB on Business, and depends on the domain's plan, not the
  Workers plan. Artifacts' own 64 MiB push limit is lower, so Artifacts rejects a large
  push before the Worker limit matters.
- gzip request bodies pass through unchanged (the proxy forwards `content-encoding`
  and the raw body), and Artifacts accepts them.
- With chunked pushes git first sends a 4 byte probe request to `git-receive-pack`
  (seen as `requestContentLength":"4"`), then the real push. Both returned 200.
- `POST .../info/lfs/locks/verify` appears in the Cloudflare request log before each
  LFS push and gets the proxy's 404. Same as locally.
- `void.lock.json` records compatibility date 2026-02-24 (Void's built-in default),
  while the built Worker config uses 2026-11-01 from `void.config.ts`. The deployed
  Worker follows the build. Minor mismatch; noted in `docs/ISSUES.md`.

Writes to `test/test` in this run: about 9 more commits, including three 20 MiB random
files (about 60 MiB) and two small text files for the gzip test. The repo now holds
roughly 65 MiB of test data.

## R4: R2 presigned URLs with the LFS client

Date: 2026-11-06 (UTC 2026-11-07). Client: git 2.53.0.windows.1, git-lfs 3.7.1. Code:
`server/services/presign.ts` (aws4fetch 1.0.20), the batch stub in
`server/services/lfs-stub.ts` now returning presigned URLs, `server/names.ts`. Script:
`scripts/r4-smoke.sh`. Bucket: `lfsx-test`, keys under `<namespace>/<repo>/<oid>`.
Presigned URLs expire after 900 seconds and sign only the `host` header.

Result: works end to end, locally and on the deployed Worker. A 100 MB file
round-trips with matching checksums, and no file bytes pass through the Worker.

Deployed run (redacted, abridged). T2, push of a 1 KiB and a 100 MB LFS file with a
credential helper:

```
push took 11s
      1 > Authorization: Basic <redacted>
      1 > Content-Length: 104857600
      2 > Content-Type: application/octet-stream
      2 > Host: <account>.r2.cloudflarestorage.com
      3 > Host: hoard.<subdomain>.workers.dev
      1 > PUT /lfsx-test/test/test/1dc7f21c...?X-Amz-Expires=900&X-Amz-Date=20261107T074601Z&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=<cred>&X-Amz-SignedHeaders=host&X-Amz-Signature=<sig> HTTP/1.1
PASS: LFS push of both files
```

T3, objects checked in R2 with a signed HEAD:

```
r4-small-1794037560.bin: status=200 size=1024 (expected size=1024)
r4-big-1794037560.bin: status=200 size=104857600 (expected size=104857600)
```

T4, fresh clone with `GIT_LFS_SKIP_SMUDGE=1`, then `git lfs pull -I <both files>`:

```
lfs pull took 9s
      1 trace git-lfs: HTTP: GET https://<account>.r2.cloudflarestorage.com/lfsx-test/test/test/1dc7f21c...
PASS: git lfs pull
PASS: r4-small-1794037560.bin checksum matches after download
PASS: r4-big-1794037560.bin checksum matches after download
```

Worker request log for the whole deployed run (`void project logs`):

```
     14 GET /git/test/test.git/info/refs
      2 POST /git/test/test.git/git-receive-pack        (604 and 767 bytes)
     11 POST /git/test/test.git/git-upload-pack
      3 POST /git/test/test.git/info/lfs/locks/verify
     14 POST /git/test/test.git/info/lfs/objects/batch
any request to R2 or any PUT through the Worker: 0
```

T5, unscoped `http.extraHeader="Authorization: Bearer <token>"`: git-lfs sent the header
on every PUT to R2 (19 `Authorization: Bearer` lines in the trace), R2 answered `400`
eight times, and the push failed. Reproduced by hand against a fresh presigned URL:

```
PUT <presigned url> with "Authorization: Bearer not-the-real-token"
<Error><Code>InvalidRequest</Code><Message>Missing x-amz-content-sha256</Message></Error>
status=400
same URL without the header: status=200
```

T6, the same header scoped to the proxy (`http.https://hoard.<subdomain>.workers.dev/.extraHeader`):

```
      1 > POST /git/test/test.git/info/lfs/objects/batch HTTP/1.1
      1 > Authorization: Bearer <redacted>
      1 > PUT /lfsx-test/test/test/c3659242...?<presign> HTTP/1.1
      1 > Host: <account>.r2.cloudflarestorage.com
      1 < HTTP/1.1 200 OK
PASS: LFS push with URL-scoped header
```

What it means:

- Presigned PUT and GET work with the stock git-lfs basic transfer. The client sends
  `Content-Type: application/octet-stream` on the PUT. Because only `host` is signed,
  that header cannot break the signature.
- File bytes go straight between the client and R2. The Worker only signs URLs: the 100
  MB upload and download took about 10 seconds each and never appeared in the Worker
  log. So the Workers 100 MB body limit does not apply to LFS files.
- With a credential helper or userinfo in the URL, git-lfs sends credentials only to
  the proxy, and `authenticated: true` in the batch response keeps it from asking for
  credentials for R2.
- Unscoped `http.extraHeader` breaks uploads and also sends the Artifacts token to R2.
  Users who prefer a header must scope it to the proxy URL. The README (B3) must say so.
- R2 rejects a presigned request that also carries an `Authorization` header, with a
  misleading message (`Missing x-amz-content-sha256`), because it treats the header as
  header-based S3 signing.
- When an upload action fails, git-lfs asks the batch route again before each retry, so
  a failing upload produced 8 batch calls (seen in the T5 log). Fresh presigned URLs per
  retry are fine; the 900 second expiry is not a problem for retries.
- Per-file ceiling: R2 allows 5 GiB in one PUT (SPEC 5.2), and basic transfer uses one
  PUT per object. The stock client offers only `basic`, `ssh` and `lfs-standalone-file`
  transfers (R1 batch request), so there is no multipart option without a custom
  transfer agent. 5 GiB was not uploaded.
- Void's storage guide does not mention presigned URLs, so `aws4fetch` is needed for
  presigning (SPEC 4 VERIFY item settled).
- Every LFS push still calls `locks/verify` first and gets the proxy's 404 (as in R3).

Writes in this milestone: 2 objects of 100 MB and several of 1 KiB in `lfsx-test` (one
local run, one deployed run), and about 8 commits of pointers to `test/test`.

## R5: authentication

Date: 2026-11-07. Sources: Artifacts docs (Workers binding, REST API, Authentication,
Repositories; read 2026-11-07) and `scripts/r5-tokens.sh` against `test/test`. Tokens
were minted with `npx wrangler@4.158.0 artifacts repos issue-token` (wrangler not added
to the project).

### What the docs say

- Artifacts tokens are repo-scoped, with scope `read` (clone, fetch, pull) or `write`
  (also push). A token for one repo does not work on another repo in the same namespace.
- Tokens can be minted from the Workers binding (`repo.createToken(scope, ttl)`), the
  REST API (`POST /artifacts/namespaces/:ns/tokens`, needs a Cloudflare API token with
  Artifacts Edit), the dashboard, and `wrangler artifacts repos issue-token`.
- REST TTL: minimum 60 seconds, maximum 31,536,000 (1 year), default 86,400 (24 hours).
  The default explains the maintainer's 24 hour "initial token".
- The binding also has `listTokens()` (id, scope, state, dates; never the plaintext) and
  `revokeToken(tokenOrId)`. There is no call that validates a token. Void's docs do not
  mention an Artifacts binding.

### Probe results (redacted)

```
read, ttl 172800:    expires_at 2026-11-09T08:06:19.140Z
read, ttl 31536001 (one second over the documented maximum):
  ttl must be between 60 and 31536000 seconds [code: 10103]

GET info/refs?service=...                    upload-pack      receive-pack
no Authorization header                      401              401
garbage bearer                               401              401
write token (bearer)                         200              200
write token (basic, token as password)       200              200
read token (bearer)                          200              403
read token (basic)                           200              403
write token, expiry edited +1 day            200              200
write token, expiry suffix removed           200              200
write token on another repo name             403              403
maintainer's initial token (bearer)          200              200
POST git-receive-pack with read token:       403
read token, 75 s after a 60 s ttl            403              403
timing, 10 receive-pack checks: min 123 ms, median 138 ms, max 440 ms
```

`credential.useHttpPath=true` with one stored credential for
`https://<proxy>/git/test/test.git` (deployed proxy, LFS push):

```
trace git-lfs: HTTP: 401
trace git-lfs: creds: git credential fill ("https", "hoard.<subdomain>.workers.dev", "git/test/test.git")
trace git-lfs: Filled credentials for https://hoard.<subdomain>.workers.dev/git/test/test.git
trace git-lfs: HTTP: 200
push exit 0
```

What it means:

- A Worker can validate an Artifacts token with one Git request to Artifacts:
  `info/refs?service=git-upload-pack` answers "may this token read this repo" and
  `info/refs?service=git-receive-pack` answers "may it push". 200 means yes, 403 means
  wrong scope, wrong repo or expired, 401 means missing or unknown. It costs one
  subrequest of about 140 ms.
- Artifacts enforces expiry on its own side. The `?expires=` suffix is only a label:
  editing or removing it changes nothing, and an expired token is refused anyway.
- An expired token gets 403, not 401. git only asks the credential helper again on 401,
  so after expiry users see a plain "403" failure and must replace the stored token by
  hand. This affects Git and LFS alike, with or without hoard.
- Tokens can live up to a year, so a long-lived per-repo credential is possible without
  hoard minting anything. The operator mints it in the dashboard or with wrangler.
- Per-repo tokens on one host need `credential.useHttpPath=true` for the hoard host when
  a user works with more than one repo. git-lfs strips `/info/lfs` and asks the helper
  for the same path as git, so one stored credential per repo covers Git and LFS.
- Not tested: revocation (wrangler has no revoke command; the binding and REST API do).
  Expected to behave like expiry, since validation is done by Artifacts.

### Options

Option A: forward the user's Artifacts token, and validate it for LFS calls.

- Git routes: unchanged. Artifacts already checks the token.
- LFS batch: before signing URLs, the Worker sends the caller's `Authorization` to
  Artifacts' `info/refs` for the same repo (receive-pack for upload, upload-pack for
  download) and only continues on 200. 401 is passed back as 401 with
  `LFS-Authenticate`; 403 as 403.
- One credential per repo, minted by the operator with a TTL of up to a year. Artifacts
  stays the single source of truth for scope, repo, expiry and revocation.
- No storage, no new secrets, no Artifacts binding. About 30 lines of code.
- Costs: one subrequest of about 140 ms per batch call (one or two per push or pull),
  counted against the Artifacts limit of 2,000 Git requests per 10 seconds per repo.
- Risk: it relies on Git endpoint status codes as an authorization check, which is
  observed behavior, not a documented contract.

Option B: hoard issues its own tokens and mints Artifacts tokens behind the scenes.

- hoard stores its own tokens (hashed in KV or D1) with a user to repo mapping, issues
  them through an admin route, and for each request swaps the caller's hoard token for
  an Artifacts token minted with the binding (`createToken`) and cached until it nears
  expiry.
- One credential per user across all their repos, lifetimes and 401-on-expiry fully
  under hoard's control.
- Costs: storage, an admin flow, token swapping in the passthrough, an Artifacts binding
  that Void does not document (untested config pass-through), and a few hundred lines of
  code. The Worker can mint write tokens for every repo in the namespace, so a bug or
  leak in hoard exposes all repos.
- It reimplements part of what Artifacts already does (scopes, expiry, revocation) and
  makes hoard the source of truth instead.

### Recommendation: Option A

Option A keeps hoard stateless and leaves every authorization decision to Artifacts. It
meets "one credential" per repo, and the year-long TTL removes the 24 hour problem.

Flagged tradeoff (simplicity versus correctness and experience):

- A is simple and exactly as correct as Artifacts itself, but it depends on observed
  status codes rather than a documented validation API, adds about 140 ms per LFS batch
  call, and gives users one credential per repo plus a one-time `useHttpPath` setting
  when they use several repos. Expired tokens fail with 403 instead of prompting.
- B gives one credential per user and nicer expiry handling, but it is much more code,
  needs state and an undocumented binding config, and concentrates write access to every
  repo in hoard.
- A middle step, if the 140 ms matters later: cache a successful check for a short time
  (for example 60 seconds) keyed by a hash of the token and repo. Not recommended for
  the first version, because it delays revocation by that window.

### Risk of relying on observed status codes (option A)

hoard only needs a decision for LFS batch calls. Git traffic goes to Artifacts, which
checks the token itself. What option A relies on, by source:

| Piece                                                                       | Source                         |
| --------------------------------------------------------------------------- | ------------------------------ |
| Tokens are repo-scoped; `read` allows clone and fetch, `write` also push    | Artifacts docs                 |
| Tokens expire and can be revoked                                            | Artifacts docs                 |
| `info/refs?service=...` is the first request of every clone and push        | Git smart HTTP protocol        |
| A missing or unknown token gets 401                                         | HTTP and Git convention        |
| Write scope is enforced at `info/refs?service=git-receive-pack` (read: 403) | Observed in R5, not documented |
| Wrong repo and expired tokens get 403                                       | Observed in R5, not documented |

The documented promise is "a read token cannot push". The undocumented detail is where
Artifacts enforces it: at the first `info/refs` request (observed), or only at the
later `POST git-receive-pack`. The Git protocol allows either.

What could go wrong:

1. Artifacts changes the status codes (for example 404 for a wrong repo). If hoard
   accepts only an exact 200, this causes refusals: a visible outage, no exposure.
2. Artifacts moves the write check to the push POST. A read token would then get 200 on
   the receive-pack check, and hoard would sign upload URLs for a reader. The reader
   still cannot push commits (Artifacts refuses the POST), but could upload junk to R2
   (storage cost) and, more seriously, overwrite an existing object with different
   bytes under the same oid, because a plain presigned PUT does not check the content.
   The overwrite gap exists for write-token holders today under either option.
3. A garbage token suddenly gets 200. That would be an Artifacts security bug that also
   breaks Git itself, not a hoard-specific risk.

Mitigations (added to roadmap B1 and B2):

1. Fail closed: only an exact 200 counts as allowed.
2. Content-checked uploads: sign `x-amz-checksum-sha256` (the oid as base64) into each
   presigned PUT and return it in the upload action's `header`, so R2 rejects bytes that
   do not match the oid. Combined with the existence check (no upload action for objects
   already stored), this closes the overwrite risk for both options. Not yet tested:
   whether git-lfs sends action headers on the PUT and R2 enforces the checksum on a
   presigned URL.
3. Contract check: `scripts/r5-tokens.sh` asserts the observed codes (read token gets
   403 on receive-pack). Run it in the B2 integration test and after Artifacts changes,
   so a behavior change is caught early.
4. One file: put the check in a single function, for example
   `checkArtifactsAccess(token, repo, "read" | "write")`, with a comment that it relies on
   observed behavior (TECH_STACK code style rule for undocumented internals). A future
   documented API, or option B, then replaces one file.
5. Ask Cloudflare to document the Git status codes or add a validate method (draft in
   `docs/ISSUES.md`).

Option B does not remove this class of risk. It swaps it for an undocumented binding
config through Void, and Git traffic depends on Artifacts' token handling either way.
It does remove the reliance on these status codes for LFS calls.

With fail-closed handling and content-checked uploads, the worst realistic outcome of a
behavior change under option A is refusal, not exposure. The remaining exposure is junk
uploads by a read-token holder.

### Decision

2026-11-07: the maintainer accepted option A, with the mitigations above (SPEC D2 and
D3).

## R2: limit probing

Date: 2026-11-07. Client: git 2.53.0.windows.1. Script: `scripts/r2-limits.sh`, run
with `PROXY` set so probe 1 also goes through the deployed Worker. Files are `.dat`, not
tracked by LFS, so they reach Artifacts as normal Git blobs. Random bytes stand in for
already-compressed files (zip, video): Artifacts sees only how well bytes compress, not
the file type.

Results (redacted, abridged):

```
-- 1. random file 1 KiB over 32 MiB
REJECTED: random 32 MiB + 1 KiB (5s)
    remote: error: artifacts_git_receive_pack_object_too_large: a pushed object is 33,555,456 bytes (32.0 MiB) uncompressed; the per-object limit is 33,554,432 bytes (32.0 MiB).
    remote: error: to list files over the limit with their paths, run: git rev-list --objects --all | git cat-file --batch-check='%(objectsize) %(rest)' | awk '$1 > 33554432'
    remote: error: the limit applies to each file, not to repository storage; retrying the same push will fail again.
    remote: error: remove the file from the pushed commits; a later commit that deletes it is not enough.
-- 1b. the same push through the proxy
REJECTED: random 32 MiB + 1 KiB, via proxy (6s)
    (identical remote messages)
-- 2. random (incompressible, like a zip) files just under 32 MiB
REJECTED: random 32 MiB - 1024 bytes (6s)
    error: remote unpack failed: zlib member compressed data exceeds maximum
     ! [remote rejected] HEAD -> main (zlib member compressed data exceeds maximum)
ACCEPTED: random 32 MiB - 16384 bytes (8s)
-- 3. compressible file of 40 MiB (repeated text)
REJECTED: compressible 40 MiB text (1s)
    remote: error: artifacts_git_receive_pack_object_too_large: a pushed object is 41,943,040 bytes (40.0 MiB) uncompressed; the per-object limit is 33,554,432 bytes (32.0 MiB).
-- 4. push of about 66 MiB in three 22 MiB random files
REJECTED: three 22 MiB random files in one push (12s)
    remote: error: artifacts_git_receive_pack_request_too_large: this push sent 69,227,711 bytes (66.0 MiB); the per-push limit is 67,108,864 bytes (64.0 MiB).
    remote: error: push in smaller steps, for example older commits first with git push <remote> <commit>:<branch>, or split large changes across commits.
```

What it means:

- The per-file limit is 33,554,432 bytes of uncompressed content. A compressible file
  over that is rejected even though it would compress to almost nothing.
- Incompressible files hit a second check a little earlier: zlib makes them slightly
  larger, and the compressed form must also fit. The practical ceiling for zips, video
  and other already-compressed files is between 16 KiB and 1 KiB below 32 MiB (the exact
  point was not searched). This confirms the docs' "rejected slightly below 32 MiB".
- The over-limit messages are clear and actionable, and they reach the user unchanged
  through the proxy. The near-limit message for incompressible files
  (`zlib member compressed data exceeds maximum`) is not: it names no file and no limit.
  Noted in `docs/ISSUES.md`.
- The per-push limit counts the bytes sent (69,227,711 for three 22 MiB files), and the
  message tells the user to push in smaller steps.
- Artifacts rejects only after the whole push has been sent (5 to 12 seconds here), so a
  user with a too-large file waits for the upload before seeing the error.
- For hoard: a large file whose pattern is not in the seeded `.gitattributes` fails with
  these messages. The README (B3) should show them and say "add the pattern to
  `.gitattributes` and recommit", since the error text points at Git, not at LFS.
- The 1 GB repo limit was not probed, as planned (SPEC 5.2).

Writes: one accepted random file of 33,538,048 bytes in `test/test`. Rejected pushes
store nothing.

## R6: repo seeding

Date: 2026-11-07. Approach (chosen with the maintainer): an operator script with real
`git`. Artifacts has no file-write or commit API: the binding and REST API are
control-plane only, and "the Git protocol is the data-plane interface" (Artifacts
Repositories page). So seeding needs a Git push. Options considered:

1. The Worker builds the seed commit itself (blob, tree, commit, pack) and POSTs it to
   `git-receive-pack`. Rejected: hand-written Git object code, a SPEC non-goal, and it
   needs an admin-protected trigger route.
2. The Worker forks a template repo with the Artifacts binding. One call, but it needs
   the binding through Void (undocumented) and an admin route. Kept as the path for
   self-service repo creation later.
3. An operator script (`scripts/create-repo.sh`): wrangler creates the repo and mints a
   write token into a file, real `git` pushes one commit with `seed/gitattributes`.
   Chosen.
4. Adding the seed during the user's first push. Not possible: the proxy streams the
   user's pack unchanged.

Creating `lfsx-test-seed` through the deployed proxy (redacted):

```
Creating repo test/lfsx-test-seed
Minting a write token (ttl 172800 seconds)
Pushing the seed commit to https://hoard.<subdomain>.workers.dev/git/test/lfsx-test-seed.git
Done.
  token file:  <scratchpad>/lfsx-test-seed.token (write scope, expires 2026-11-09T08:33:29.167Z)
```

`scripts/r6-smoke.sh`, plain git with a credential helper and no `git lfs track`:

```
-- T1: clone the seeded repo
PASS: clone
    .gitattributes has 14 LFS patterns
    48e1a80 Seed .gitattributes for Git LFS
-- T2: add a .bin and a .psd with plain git add, commit, push
Uploading LFS objects: 100% (2/2), 6.3 MB | 0 B/s, done.
PASS: push
    git lfs ls-files:
      1e026959cf * cheese.bin
      6590da18c4 * wheel.psd
-- T3: Artifacts holds pointers, R2 holds the bytes
PASS: cheese.bin in Git is a pointer (132 bytes)
PASS: cheese.bin in R2 (status and size: 200 5242880)
PASS: wheel.psd in Git is a pointer (132 bytes)
PASS: wheel.psd in R2 (status and size: 200 1048576)
-- T4: fresh normal clone downloads the files automatically
PASS: fresh clone
PASS: cheese.bin checksum matches after clone
PASS: wheel.psd checksum matches after clone
-- T5: expected catch: pushing an unrelated local repo is rejected
     ! [rejected]        main -> main (fetch first)
PASS: unrelated local repo push is rejected (status 1)
```

What it means:

- The SPEC goal flow works: clone, `git add`, commit, push, with stock git and git-lfs,
  one remote URL and one stored credential. The seeded `.gitattributes` sent both files
  to LFS without `git lfs track`, and a fresh clone fetched them automatically.
- Seeding helps only the "clone first" flow. A user who starts with `git init` and adds
  hoard as a remote gets "rejected (fetch first)" and must run
  `git pull --allow-unrelated-histories` once, or copy `seed/gitattributes` into the
  project before the first commit. The README (B3) must show both paths.
- The seed pattern list in `seed/gitattributes` is a draft for the maintainer.
- `umask 077` has no effect on Windows, so the token file was readable by other local
  users (`-rw-r--r--`). The script now says so; keep token files in a private folder.
- Git for Windows warned about CRLF on the seed file; the committed file was LF. The
  script now sets `core.autocrlf=false` for the seed commit.
- Not covered: the seeded repo's token is the user's single credential, so whoever runs
  the script must hand it over safely. hoard itself never sees it except in requests.

## G1: go / no-go

Date: 2026-11-07. Covers R0 to R6. Recommendation: GO for Phase 2 (B1 to B3), scoped
to small teams with operator-managed repos, with the conditions in section 5.

### 1. Does the proxy approach work end to end?

Yes, on the deployed Worker with stock git 2.53.0 and git-lfs 3.7.1.

| Check                                                              | Result    | Evidence   |
| ------------------------------------------------------------------ | --------- | ---------- |
| Clone, fetch, pull, shallow clone, push through one hoard URL      | Works     | R3         |
| git-lfs finds the LFS routes on the same host with no `.lfsconfig` | Works     | R3         |
| Pushes near the 64 MiB Artifacts limit, gzip request bodies        | Work      | R3         |
| LFS uploads and downloads go straight to R2 via presigned URLs     | Works     | R4         |
| 100 MB file round-trip with matching checksums                     | Works     | R4         |
| No LFS bytes through the Worker                                    | Confirmed | R4         |
| Seeded repo: plain `git add` sends patterned files to LFS          | Works     | R6         |
| Artifacts holds only pointers (132 bytes each)                     | Confirmed | R3, R4, R6 |

SPEC 9 acceptance criteria: the 50 MB round-trip is covered by the 100 MB test in R4
(with the R4 stub, not the B1 handler); no file bytes pass through the Worker; the
Artifacts repo holds pointers only; wrong assumptions are listed near the top of this
file. B2 repeats these checks against the real B1 handler.

What did not work as assumed:

- Unscoped `http.extraHeader` sends the Artifacts token to R2 and breaks uploads (R4).
  A scoped header or a credential helper works.
- The first deploy needed `cloudflare.workers_dev: true`, or the Worker was unreachable
  (R3).
- Already-compressed files fail a few KiB below 32 MiB, with a vague message (R2).
- Users who start with `git init` and push to a seeded repo get "fetch first" (R6).

### 2. Is auth tolerable for a real user?

Yes for a small team where an operator creates repos. Not yet for a large organization.

- Setup per repo: the operator runs `scripts/create-repo.sh`, which seeds the repo and
  mints a write token lasting up to a year. The user clones, enters any username and the
  token once, and the credential helper stores it. Git and LFS then use the same token.
- Users with several repos on one hoard host set
  `git config --global credential.https://<hoard-host>.useHttpPath true` once (R5).
- Remaining friction: one token per repo, because Artifacts tokens are repo-scoped. An
  expired token gets 403, so git fails instead of prompting, and the user replaces the
  stored token by hand. Users of `http.extraHeader` must scope the header.
- Security: hoard stores no credentials, and Artifacts decides scope, repo, expiry and
  revocation. The LFS check relies on observed status codes, mitigated in B1 (fail
  closed, content-checked uploads, contract check). Revocation was not tested.
- A large organization would want one credential per person across repos. That is
  option B from R5 (hoard-issued tokens), a much bigger build, out of scope for v1.

### 3. Is the cost sensible?

Prices, read 2026-11-07:

- Workers Paid: $5 per month, including 10 million requests and 30 million CPU ms.
- Artifacts (Workers Paid only): 10,000 operations per month included, then $0.15 per
  1,000; 1 GB-month included, then $0.50 per GB-month. Billing starts 2026-11-12 per the
  pricing page (updated 2026-10-28), which replaces the 2026-10-14 date in the open beta
  changelog.
- R2 Standard: 10 GB-month, 1 million Class A and 10 million Class B operations free per
  month, then $0.015 per GB-month, $4.50 per million Class A, $0.36 per million Class B.
  Egress is free.
- GitHub LFS (VERIFY, sources disagree on the included amounts): $0.07 per GiB-month of
  storage and $0.0875 per GiB of download bandwidth beyond the included quota, per
  GitHub's billing docs. Third-party 2026 sources list 10 GiB of each included on Free
  and Pro.

Monthly estimates. Pointer repos stay inside Artifacts' free 1 GB, and LFS objects
average 50 MB, so R2 operation counts stay inside the free tier:

| Scenario                                                 | hoard (Workers Paid + Artifacts + R2) | R2 + standalone LFS Worker, Git elsewhere | GitHub LFS (storage + bandwidth) |
| -------------------------------------------------------- | ------------------------------------- | ----------------------------------------- | -------------------------------- |
| Small team: 50 GB LFS, 200 GB downloaded, 20,000 Git ops | about $7 ($5 + $1.50 ops + $0.60 R2)  | about $0.60 (Workers Free is enough)      | about $19 ($2.80 + $16.60)       |
| Larger: 1 TB LFS, 2 TB downloaded, 50,000 Git ops        | about $26 ($5 + $6 ops + $14.85 R2)   | about $15                                 | about $243 ($69 + $174)          |

Reading the table:

- Compared with GitHub LFS, hoard is several times cheaper, mostly because R2 egress is
  free and GitHub charges for LFS bandwidth.
- Compared with R2 plus a standalone LFS Worker and Git hosted elsewhere (fallback F1),
  hoard costs about $6 to $11 more per month: the Workers Paid subscription and Artifacts
  operations. On an account that already pays for Workers Paid, the difference is only
  the Artifacts operations. That money buys the seamless setup (one URL, one credential,
  no committed `.lfsconfig`) with everything on Cloudflare.
- Unknown at G1: whether the `info/refs` validation calls count as Artifacts
  operations. Answered in B5: they produce no Artifacts events, so LFS batch calls add
  no operations.
- R2 storage only grows, because LFS has no server-side garbage collection (B4).

### 4. What breaks if Cloudflare changes Artifacts?

Artifacts is in open beta and has already changed during this experiment's lifetime (a
1 GB limit for repos created from 2026-09-29, and a moved billing date).

| Change                                              | Effect on hoard                                        | Mitigation                                      |
| --------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------- |
| Token status codes change                           | LFS checks refuse (fail closed): outage, no exposure   | Contract check in B2; ISSUES draft              |
| Write check moves from `info/refs` to the push POST | A read token could upload LFS objects, but not commits | Content-checked uploads, dedupe, contract check |
| Remote URL shape changes                            | Passthrough breaks                                     | One function (`upstreamUrl`)                    |
| Limits change (file, push, repo size)               | Users hit new errors; LFS files are unaffected         | Document; LFS keeps large files out of Git      |
| Pricing changes                                     | The cost table changes                                 | Re-check before wider use                       |
| Artifacts starts serving LFS itself                 | No effect: hoard answers LFS routes first              | Possible future alternative to R2               |
| Artifacts is discontinued                           | Git hosting must move                                  | Exit path below                                 |

Exit path: Git history is plain Git (`git clone --mirror` works), and LFS objects are
plain files in R2 under `<namespace>/<repo>/<oid>`, which any LFS server can serve. No
data is locked in.

### 5. Recommendation

GO for Phase 2 (B1 handler, B2 integration test, B3 README), for small teams with
operator-managed repos, on these conditions:

1. B1 includes the R5 mitigations: one fail-closed access check, content-checked uploads
   (first test that git-lfs and R2 support the signed checksum header), and dedupe.
2. B2 includes the token contract check, so a change in Artifacts' behavior is caught.
3. While Artifacts is in beta, hoard holds no data that exists nowhere else.
4. Re-check Artifacts pricing and limits before any wider use.

NO-GO would be the right call if one credential per person across many repos is a hard
requirement for v1 (that needs option B), or if paying for Workers Paid is not
acceptable (then F1, the standalone LFS server, is the cheaper path).

### Throwaway resources to delete when Phase 1 evidence is no longer needed

See the resources table near the top: the `test/test` and `lfsx-test-seed` Artifacts
repos, the `lfsx-test` R2 bucket (about 216 MB), the R2 API token and its Worker
secrets, and the short-lived test tokens (they expire on their own). The `hoard` Worker
stays for Phase 2.

### Decision

2026-11-07: the maintainer gave an explicit GO for Phase 2 (B1 to B3), on the
conditions in section 5.

## B1 verify: R2 enforces a signed checksum header on presigned PUTs

Date: 2026-11-07. Script: `scripts/b1-checksum-probe.ts` (aws4fetch 1.0.20, against
`lfsx-test`, one tiny object under `probe/`, deleted afterwards). The presigned PUT was
signed with an `x-amz-checksum-sha256` header holding the base64 SHA-256 of the content.

```
SignedHeaders: host;x-amz-checksum-sha256
wrong bytes, correct checksum header                 400 BadDigest
right bytes, no checksum header                      403 SignatureDoesNotMatch
right bytes, different checksum header               403 SignatureDoesNotMatch
right bytes, correct checksum header                 200
cleanup DELETE                                       204
```

What it means: with the checksum signed into the URL, R2 stores only bytes whose SHA-256
matches the oid. A client cannot drop the header or swap in another hash. This closes the
overwrite risk from R5 for presigned uploads. Still to confirm in the deployed B1 run:
git-lfs sends the action `header` on its PUT. (Confirmed below.)

## B1: LFS handler, deployed

Date: 2026-11-07. Code: `server/services/lfs.ts`, `server/services/artifacts-access.ts`,
`server/services/presign.ts`, routes for `objects/batch` and `locks/verify`. Checks:
`scripts/r4-smoke.sh` (BIG_MB=20) and `scripts/b1-checks.sh` against the deployed Worker.

git-lfs sends the checksum header. The R4 smoke push used upload URLs signed with
`X-Amz-SignedHeaders=host%3Bx-amz-checksum-sha256`, and both PUTs succeeded. A signed
header that the client did not send would have failed with 403 (B1 verify above), so
git-lfs applies the action `header` to its PUT.

```
-- T2: push a 1 KiB and a 20 MB LFS file
      1 > PUT /lfsx-test/test/test/6600fd16...?...&X-Amz-SignedHeaders=host%3Bx-amz-checksum-sha256&... HTTP/1.1
PASS: LFS push of both files
PASS: r4-small-1794041474.bin stored in R2
PASS: r4-big-1794041474.bin stored in R2
PASS: unscoped header mode fails as expected (R2 rejects the extra Authorization header)
PASS: LFS push with URL-scoped header
```

T4 (fresh clone and `git lfs pull`) failed in that run because the clone got a 503:
`fatal: unable to access '.../test/test.git/': The requested URL returned error: 503`.
The Worker logged the request as `ok`, so the 503 came from Artifacts and was passed
through. No LFS call was made. Rerun right after:

```
clone ok (attempt 1)
lfs pull exit 0
trace git-lfs: HTTP: POST .../info/lfs/objects/batch
trace git-lfs: HTTP: 401
trace git-lfs: HTTP: POST .../info/lfs/objects/batch
trace git-lfs: HTTP: 200
trace git-lfs: HTTP: GET https://<account>.r2.cloudflarestorage.com/lfsx-test/test/test/6e3711ee...
r4-big-1794041474.bin: real content, 20971520 bytes, sha256 6e3711eec11e… name oid 6e3711eec11e
r4-small-1794041474.bin: real content, 1024 bytes, sha256 6600fd16fe96… name oid 6600fd16fe96
```

Handler checks (`scripts/b1-checks.sh`, one 10 minute read token minted and not printed):

```
PASS: no credentials: 401 with LFS-Authenticate (401) {"message":"Credentials needed"}
      LFS-Authenticate header present
PASS: garbage token: 401 (401) {"message":"Credentials needed"}
PASS: read token uploading: 403 (403) {"message":"Forbidden"}
PASS: upload of a stored object: no actions (dedupe) (200) {..."objects":[{"oid":"6600fd16...","size":1024,"authenticated":true}]
PASS: upload of a new object: checksum header in the action (200)
PASS: read token downloading: download action (200)
PASS: download of a missing object: per-object 404 (200)
PASS: download with the wrong size: per-object 422 (200)
PASS: locks/verify with a write token: no locks (200) {"ours":[],"theirs":[]}
PASS: locks/verify with a read token: 403 (403) {"message":"Forbidden"}
== 10 passed, 0 failed
```

What it means:

- The GO conditions for B1 are met: one fail-closed access check, content-checked
  uploads (R2 enforces the oid, and git-lfs sends the header), and dedupe.
- A read token cannot upload, and an unknown token gets 401 so git asks its credential
  helper again.
- Artifacts can return transient 503s, which hoard passes through unchanged. Git
  reports them as "unable to access". B2 should retry a clone once before failing.

## B2: integration test

Date: 2026-11-07. Script: `scripts/b2-integration.sh` against the deployed Worker. It
creates a fresh repo with `scripts/create-repo.sh` (`lfsx-test-b2-<unix time>`), mints a
15 minute read token, runs the checks, and deletes the repo and its R2 objects. It does
not use `ARTIFACTS_TOKEN` from `.env`.

Final run (third attempt, redacted):

```
-- setup: create and seed lfsx-test-b2-1794054307 with scripts/create-repo.sh
PASS: repo created and seeded
PASS: read token minted (15 minutes)
-- 1: clone, add a 50 MB .bin with plain git add (seeded pattern), push
PASS: clone
PASS: push (7s)
PASS: git-lfs tracks big.bin without git lfs track
PASS: R2 holds big.bin at full size
PASS: Artifacts holds a pointer (133 bytes)
-- 2: delete the clone, clone fresh, git lfs pull, compare checksums
PASS: fresh clone (11s, files downloaded during checkout)
PASS: git lfs pull
PASS: checksum matches
-- 3: push the same content again, confirm no second upload
PASS: push of identical content
PASS: no upload to R2 (PUT requests: 0)
-- 4: download with a bad token fails cleanly
PASS: bad token: git lfs pull fails (exit 2) and the file stays a pointer
-- 5: an LFS upload with a read token is refused
PASS: read token can clone
PASS: read-token push refused (exit 128)
    fatal: unable to access '.../lfsx-test-b2-1794054307.git/': The requested URL returned error: 403
PASS: LFS batch upload with a read token: 403 (got 403)
PASS: nothing stored in R2 for the refused file
-- 6: bytes that do not match the oid are rejected by R2
PASS: mismatched bytes rejected by R2 (400 BadDigest)
PASS: nothing stored under the claimed oid
-- 7: token contract check (FINDINGS R5); option A depends on these answers
PASS: read token, upload-pack: 200
PASS: read token, receive-pack: 403 (got 403; a 200 here makes option A's write check unsafe)
PASS: write token, receive-pack: 200
PASS: unknown token: 401
== 23 passed, 0 failed
-- cleanup: deleting test/lfsx-test-b2-1794054307 and its R2 objects
    repo deleted
```

Afterwards, an R2 listing of `test/lfsx-test-b2-` returned `<KeyCount>0`, and
`wrangler artifacts repos list --namespace test` showed only `lfsx-test-seed` and `test`.

The two earlier runs found problems in the test, not in hoard:

1. Step 4 hung for over 10 minutes. A trace with a 60 second limit showed the sequence:
   batch 401, `git credential fill` (the bad token), batch 401,
   `git credential reject` (the store file was emptied), then a second
   `git credential fill` that never returned (`exit status 143` when killed). With no
   stored credential, git asked the askpass helper, and this shell had inherited
   `GIT_ASKPASS` pointing at VS Code's helper (`SSH_ASKPASS` at Git for Windows'
   `git-askpass.exe`). `GIT_TERMINAL_PROMPT=0` only blocks terminal prompts. The script
   now points both at a helper that exits 1, so git fails fast. A real user with a bad
   token would simply see a login prompt.
2. Step 5 expected hoard's LFS route to answer the read token with 403. But git asks
   `info/refs?service=git-receive-pack` before it runs the LFS pre-push hook, and
   Artifacts already refuses a read token there:
   `fatal: unable to access '...': The requested URL returned error: 403`. The script now
   accepts a refusal at either layer, and checks hoard's batch API refusal directly.

The first run was cut short while step 4 hung. Its cleanup still ran when the task was
stopped: the repo was gone afterwards and R2 held no objects under its prefix.

What it means:

- Every acceptance criterion in SPEC 9 is now shown against the real B1 handler: a
  50 MB file round-trips through push, fresh clone and `git lfs pull` with identical
  checksums; no file bytes pass through the Worker (uploads go to R2, and no PUT for an
  identical re-push); Artifacts holds pointers only.
- The GO conditions are covered: read-token uploads are refused at both layers,
  mismatched bytes are rejected by R2, and the token contract still holds.
- Unattended test runs on Windows must neutralize inherited askpass helpers, not only
  set `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never`.

## B5: do hoard's access checks count as Artifacts operations?

Date: 2026-11-07, before Artifacts billing starts (2026-11-12), so the runs cost nothing.

### What the docs say

- Pricing (developers.cloudflare.com/artifacts/platform/pricing/, updated 2026-10-28):
  "Operations: the number of repo operations, such as `create`, `push`, `pull`, and
  `clone`." It does not map operations to Git HTTP requests, and does not mention
  `info/refs`, control-plane calls, tokens, or failed requests.
- Metrics (developers.cloudflare.com/artifacts/observability/metrics/, updated
  2026-04-25): GraphQL dataset `artifactsEventsAdaptiveGroups`, filtered by
  `accountTag`, kept for 31 days. Metric `count` ("includes successful actions and
  errors"), dimensions `repository`, `eventKind` (`action` or `error`), `eventType`,
  `errorMessage` and time buckets down to one minute. Documented action types are
  `create`, `fork`, `push`, `pull`, `delete`. The roadmap's page title "Monitor
  repository usage" does not exist; this Metrics page is the nearest.
- Neither page says whether metric events and billed operations are the same count.

### Method

`scripts/b5-usage.sh <start>` queries the dataset (read only; API token from
`wrangler auth token`, passed only in a header). `scripts/b5-probe.sh` sends three kinds
of traffic to the existing `test/lfsx-test-seed` repo, one clock minute each, with one
10 minute read token:

- A (13:39 UTC): 20 direct `GET info/refs?service=git-upload-pack` to Artifacts with no
  `Git-Protocol` header. This is exactly the request hoard's access check sends.
- B (13:40): 20 LFS batch download calls through the deployed hoard. Each runs one
  check of kind A, then answers with a per-object 404 for an unstored oid.
- C (13:41): 3 `git clone` straight from Artifacts, as a reference.

Then `scripts/b2-integration.sh` ran once (13:41:38 to 13:42:28, 23 of 23 passed, repo
`lfsx-test-b2-1794058898` created and deleted by the script).

### Results (redacted)

Probe (all A and B requests answered 200, all clones succeeded):

```
2026-11-07T13:38:00Z  test/lfsx-test-seed  action  token_create  1
2026-11-07T13:41:00Z  test/lfsx-test-seed  action  pull          3
```

No events at all in 13:39 (A) or 13:40 (B). The 3 clones gave 3 `pull` events.

B2 run, all events for its repo:

| Event          | Count | Matches in the script                                      |
| -------------- | ----- | ---------------------------------------------------------- |
| `create`       | 1     | `create-repo.sh` creates the repo                          |
| `token_create` | 2     | write token (`create-repo.sh`) and read token              |
| `push`         | 3     | seed push, step 1 push, step 3 push                        |
| `pull`         | 5     | clones in steps 1 (two), 2, 4 and 5                        |
| `delete`       | 1     | cleanup                                                    |
| (none)         | 0     | about 10 LFS batch calls (one access check each), the      |
|                |       | refused read-token push (403 at `info/refs`), and the four |
|                |       | step 7 probes (200, 403, 200, 401)                         |

12 events, the same breakdown as the previous B2 run (`lfsx-test-b2-1794054307`, earlier
the same day). Events appeared in the dataset about 3 minutes after the requests.

The history since 2026-11-06 (128 events) also shows types the Metrics page does not
list: `token_create`, `read`, `namespace_list`, and errors such as `clientError` with
"push rejected" (R2 limit probes) and "token_create rejected". Refused `info/refs`
requests (401, 403) never produced an error event.

### What it means

- A ref advertisement (`info/refs`) alone is not an Artifacts event, whether it succeeds
  or is refused. `pull` is counted for a real fetch (upload-pack) and `push` for a real
  receive-pack. hoard's access checks add no operations, so the LFS side of hoard costs
  nothing in Artifacts operations.
- Token minting (`token_create`), `create` and `delete` are events. B7's admin routes
  will add one operation per call that mints, creates or deletes.
- One B2 run costs 12 operations, about 0.1% of the free 10,000 per month.
- The G1 cost estimates stand as written, and the "Unknown" bullet in G1 section 3 is
  answered.
- Caveat: this measures metric events, not invoice lines. The pricing page's list of
  operations matches the action events, but billing has not started. Recheck once
  after the first billed month (TODO).
- D8 is settled: no cache of successful checks. It would save nothing and would delay
  revocation and expiry by the cache window.

## B6: expired-token handling

Date: 2026-11-07. git 2.53.0.windows.1, git-lfs 3.7.1. Evidence from step 8 of
`scripts/b2-integration.sh`, run against local `vp dev` (31 of 31 passed) and then the
deployed Worker after `npm run deploy` (31 of 31 passed). Deployed run, step 8, redacted:

```
-- 8: an expired token gets 401 from hoard, and git asks for a new one (B6)
PASS: 60 second read token minted
PASS: clone with the token before it expires
    waiting 60s for the token to expire
PASS: Artifacts refuses the token after its label (got 403)
PASS: hoard Git route: 401 with WWW-Authenticate
PASS: hoard LFS route: 401 with LFS-Authenticate
PASS: git fetch fails, and git erases the stored token (helper log: erase )
    fatal: Authentication failed for 'https://hoard.<subdomain>.workers.dev/git/test/lfsx-test-b2-1794061138.git/'
PASS: the next git fetch asks the helper for a new token (helper log: get )
PASS: git lfs pull: erases the token and asks for a new one in the same run (helper log: erase get )
```

The helper log comes from a second credential helper placed after `store`, which only
records the action git sends it (`get`, `store`, `erase`).

What it means:

- The label matches Artifacts' real expiry closely: 3 seconds after the label, Artifacts
  itself refuses the token (403). So hoard's 401 does not turn away a token Artifacts
  would still accept, at least not by more than those few seconds.
- git and git-lfs react differently to the 401, and neither matches the roadmap's
  wording ("git then rejects the stored credential and asks for a new one") exactly:
  - git: the command fails once with `Authentication failed` and git tells every helper
    to erase the stored token. The next git command asks for a new one. git does not
    ask again within the same command, because it had already used a credential.
  - git-lfs: erases the token and asks for a new one within the same command.
- Either way the user no longer has to remove the stored token by hand, which was the
  goal. With the old 403, nothing was erased.
- Tokens without the label (stripped when pasted) keep the old behavior: 403 from
  Artifacts after expiry. Covered by unit tests, documented in the README.

## R7: Artifacts binding through Void, forks, repo metadata

Date: 2026-11-07. Void 1.6.2 (newest release, published 2026-11-05), wrangler 4.158.0,
`@cloudflare/workers-types` 5.20261107.1. A dev-only spike route
(`routes/spike/artifacts.dev.ts`) called the binding one operation at a time; it and the
binding config were removed afterwards. Repos: `lfsx-test-r7-*` in namespace `test`, all
deleted at the end.

### Sources

- Cloudflare: Workers binding (developers.cloudflare.com/artifacts/api/workers-binding/,
  updated 2026-10-01), REST API (.../artifacts/api/rest-api/, updated 2026-10-22),
  Authentication (.../artifacts/guides/authentication/, updated 2026-10-12). Wrangler
  config: `"artifacts": [{ "binding": "ARTIFACTS", "namespace": "<ns>" }]`, with an
  optional `remote: true` for local dev against the real service.
- The binding page does not list the fields of `info()`, `listTokens()` entries or the
  token result. `@cloudflare/workers-types` does: `ArtifactsRepoInfo` has `source:
  string | null`; `ArtifactsCreateTokenResult` is `{ id, plaintext, scope, expiresAt }`;
  `fork(name, { description?, readOnly?, defaultBranchOnly? })` takes no namespace.
  Errors carry a `code` such as `NOT_FOUND`, `ALREADY_EXISTS`, `FORK_IN_PROGRESS` or
  `INVALID_REPO_NAME`.
- Void: `cloudflare` in `void.config.ts` "passes these fields through to the generated
  Cloudflare build configuration" (config reference). Void does not mention Artifacts.
  `.dev.ts` routes are built in development only (server routing guide).

### Locally: the binding works through Void

`cloudflare.artifacts: [{ binding: "ARTIFACTS", namespace: "test", remote: true }]`
typechecked, and `vp dev` printed `Establishing remote connection...`. `c.env.ARTIFACTS`
then reached the real service. Results (redacted; `ms` is the time of the call through
the local remote-binding proxy):

```
get(missing).info()    error code NOT_FOUND "Repository not found: lfsx-test-r7-does-not-exist."
list()                 repos: lfsx-test-seed, test; each also has "status":"ready" and
                       "jurisdiction":"unrestricted", which the types do not declare
create(parent)         1573 ms  { id, name, description:null, defaultBranch:"main", remote,
                       token:"<token>?expires=<now + 86398 s>" }   (a 24 hour write token)
info(parent)           610 ms   source:null, lastPushAt:null (also null after a push)
fork(parent -> bfork)  2390 ms  { id, name, ..., remote, token }; ready at the first info()
info(bfork)            413 ms   source:"artifacts:test/lfsx-test-r7-parent"
REST POST .../repos/lfsx-test-r7-parent/fork {"name":"lfsx-test-r7-rfork"}
                       { ..., token, "objects":3 }
info(rfork), REST GET  source:"artifacts:test/lfsx-test-r7-parent"
fork(parent -> "lfsx-test-r7-x/other")   error code INVALID_REPO_NAME
createToken("read", 600)  871 ms  { id, plaintext, scope:"read", expiresAt:"...T14:42:42.894Z" }
                       the plaintext's ?expires= label is the same second (14:42:42Z)
listTokens()           330 ms  { tokens:[{ id, scope, state:"active", createdAt, expiresAt }, ...], total }
revokeToken(id)        913 ms  true
revokeToken(plaintext) 704 ms  true
delete(name)           1.1 to 1.5 s  true; info() afterwards: NOT_FOUND
```

Revocation through hoard (local `vp dev`, token minted by the binding):

```
before revoke:        git info/refs 200, LFS batch 200
right after revoke:   git info/refs 403, LFS batch 403
10 s after revoke:    git info/refs 403, LFS batch 403
listTokens after:     the revoked token is no longer listed (only active ones)
revoke by plaintext:  200 before, 403 after
```

Parent deleted before its fork (`lfsx-test-r7-p2`, fork `lfsx-test-r7-f2`): Artifacts
allowed the delete. The fork stayed usable (`info/refs` 200 with a fresh read token), and
its `source` still named the deleted parent (`artifacts:test/lfsx-test-r7-p2`).

Usage events for the run (`scripts/b5-usage.sh`): `create`, `fork`, `token_create`,
`token_revoke`, `push` and `delete`. Every control-plane write is an Artifacts operation;
`info()`, `list()` and `listTokens()` produced no events.

### Deployed: Void 1.6.2 cannot deploy the binding for hoard

`vp build` put the binding in the build output
(`"ARTIFACTS":{"type":"artifacts","namespace":"test","dev":{"remote":true}}`) and left the
`.dev.ts` route out. `npm run deploy` then stopped before the upload:

```
■ deploy: Cloudflare Worker Version upload failed (exit 1); production traffic is unchanged.
  Cloudflare binding ARTIFACTS cannot be uploaded with pinned secrets.
```

From Void's deploy code (`node_modules/void/dist/deploy-La_Ly8g_.mjs`): when the live
Worker already has secrets (`output.activeSecrets`), Void uploads the version itself
(`uploadPinnedCloudflareVersion`) instead of running wrangler, so the existing secrets
stay pinned. Its `bindingsFromOutput` handles a fixed list of binding types (D1, KV, R2,
services, workflows, send-email, analytics engine, vectorize, dispatch namespaces,
assets, version metadata and a few more) and throws for anything else, including
`artifacts`. hoard always has secrets (`ACCOUNT_ID`, `R2_*`), so every deploy takes this
path. Without secrets Void runs wrangler, which knows the binding, but hoard cannot drop
its secrets. Production was checked afterwards and is still the B6 Worker (health 200,
the temporary check route 404, an expired label still gets 401). `void.lock.json` had
recorded the binding during the attempt and was restored from git.

### What it means

- The roadmap's stop condition applies: the binding works locally through Void, but
  Void 1.6.2 cannot deploy it for hoard. B7 and B8 fall back to the Artifacts REST API
  with a Cloudflare API token stored as a Worker secret (SPEC D9).
- Tradeoff of the fallback (flagged): a binding is tied to one namespace and carries no
  secret. An API token with Artifacts Edit is a long-lived secret that can manage every
  namespace in the account, so a leak is worse. In its favour, the REST API takes the
  namespace in the URL, which suits hoard's `/git/<namespace>/...` routes better than one
  binding per namespace fixed in `void.config.ts`. Revisit when Void supports the binding
  (docs/ISSUES.md).
- The REST API was exercised for `fork` and `GET repo` only (with wrangler's login
  token). `create`, tokens and `delete` were exercised through the binding. B7 must test
  the REST forms of those itself; the docs describe them (`POST .../repos`,
  `POST .../namespaces/:ns/tokens`, `DELETE .../namespaces/:ns/tokens/:id`,
  `DELETE .../repos/:name` returning 202).
- Forks (D7): `source` identifies the parent as `artifacts:<namespace>/<repo>` for forks
  made through the binding and through REST. Forks made in the dashboard were not tested;
  the dashboard probably uses the same API, but that is unverified. A fork always lands
  in the same namespace as its parent.
- Parent lookup (B8) has a hazard: deleting the parent leaves forks working, with a
  `source` that names a repo that no longer exists. If a new repo is later created with
  that name, a fork would look up LFS objects under the new repo's prefix. Objects are
  addressed by SHA-256, so content cannot be swapped, but the fork's missing objects
  would silently depend on an unrelated repo. Copying objects at fork time (B8's first
  option) avoids this.
- Revocation works end to end through hoard and takes effect immediately. A revoked
  token gets 403, not 401, so git does not ask for a new credential (unlike the expired
  case in B6). A user whose token is revoked must remove it by hand.
- `listTokens()` lists active tokens only. Showing revoked or expired tokens needs the
  REST `state=all` query.
- Control-plane calls took 0.3 to 2.8 s each from local dev (deployed latency not
  measured). The documented limit is 2,000 control-plane requests per 10 seconds per
  namespace (SPEC 5.2), far above an operator's needs. Each create, fork, token mint,
  revoke and delete is one billed operation (B5).

## B7: admin routes, REST API checks

Date: 2026-11-08. Probes: `scripts/b7-rest-probe.ts` (REST forms), `scripts/b7-r2-probe.ts`
(R2 list and delete with hoard's S3 key), `scripts/b7-delete-lag.ts` (how fast a deleted
repo stops answering Git). All used `lfsx-test-b7-*` repos in namespace `test`, deleted by
the probes. API token: the operator's Cloudflare API token with Artifacts Edit
(`ARTIFACTS_API_TOKEN`). Tokens and the account ID are redacted.

### Sources

- Artifacts REST API page (developers.cloudflare.com/artifacts/api/rest-api/, updated
  2026-10-22): routes, request bodies and the v4 envelope. Token create:
  `POST /namespaces/:ns/tokens { repo, scope, ttl }`, ttl 60 to 31,536,000, default 86,400.
  Token revoke: `DELETE /namespaces/:ns/tokens/:id` (namespace-wide, no repo in the path).
  Token list: `GET /repos/:name/tokens?state=active|expired|revoked|all`, at most 100 per
  page.
- Workers limits page: 10,000 subrequests per invocation on Workers Paid (the default;
  it can be raised). Each R2 S3 call from the Worker is one subrequest.

### REST results (redacted)

```
GET  namespace                         200  {"namespace":"test","jurisdiction":"unrestricted","repo_count":2,...}
POST /repos {name, default_branch}     201  {id, name, description:null, default_branch:"main", remote, token:"<redacted>"}  1551 ms
POST /repos (same name)                409  errors[0] {code:10201, message:"repo already exists: <name>"}
POST /repos {name:"-bad/name"}         400  {code:10101, "Invalid repo name: must match /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/"}
POST /tokens {repo, scope:read, 600}   201  {id:"<16 lowercase alnum>", plaintext:"<redacted>", scope:"read", expires_at}
POST /tokens ttl 30                    400  {code:10103, "ttl must be between 60 and 31536000 seconds"}
POST /tokens missing repo              404  {code:10200, "Repository not found"}
GET  /repos/:name/tokens?state=all     200  [read token active, the create call's 24 hour write token active]
DELETE /tokens/:id                     200  {id}
DELETE /tokens/:id again               200  {id}   (revoking twice is accepted)
DELETE /tokens/0000000000000000        404  {code:10200, "Token not found"}
GET  tokens after revoke, state=all    200  the read token is now "state":"revoked"
GET  tokens of a missing repo          404  "Repository not found"
POST /repos/:parent/fork {name}        201  {..., token:"<redacted>", objects:0}  2954 ms
POST fork onto an existing name        409  {code:10201}
POST fork of a missing repo            404  {code:10200, "Repository not found"}
GET  fork                              200  source:"artifacts:test/<parent>"
DELETE /repos/:fork                    202  {id}
GET  fork right after delete           404
DELETE /repos/:fork again              202  {id}   (deleting a deleted repo is accepted)
```

### R2 list and delete with hoard's S3 key

```
PUT  test/lfsx-test-b7-r2-<t>/a, /b                            200, 200
GET  ?list-type=2&prefix=test/lfsx-test-b7-r2-<t>/&max-keys=1  200, <Key>.../a</Key>, IsTruncated true, NextContinuationToken
DELETE .../a                                                   204
DELETE .../a again                                             204   (missing object: still 204)
DELETE .../b                                                   204
list after deletes                                             200, KeyCount 0
```

The existing R2 key pair (Object Read and Write on the bucket) can list a prefix and
delete objects. No new R2 permission is needed.

### A deleted repo keeps answering Git for a few seconds

`DELETE /repos/:name` answers 202 Accepted. The REST metadata is gone at once, but the
Git endpoint still served the repo to its existing token right afterwards:

```
before delete:  upload-pack 200
delete:         202
+0s   REST get 404   upload-pack 200   receive-pack 200
+5s   REST get 404   upload-pack 403   receive-pack 403
```

The first local integration run caught this, because its check ran immediately after
the delete. In this measurement the window was under 5 seconds.

### Integration test (local `vp dev`, real Artifacts and R2)

`scripts/b2-integration.sh` now creates its repo with `POST /admin/repos`, mints its read
and 60 second tokens through the admin route, and ends with a revocation step and a
deletion step through the admin route. First run (50 MB file): 45 of 46 passed. The
failure was the delete window above. After changing that check to poll for up to 30
seconds: 46 of 46 passed (`BIG_MB=5`). Checked on the way:

- Admin refusals: no token 401, wrong token 401, the reserved name `template` 400.
- Create through the admin route: 201, the hoard remote, a write token. The fork of
  `test/template` carries the seeded `.gitattributes` (git-lfs tracks `big.bin` with no
  `git lfs track`). Creating it again: 409. Minting right after the fork worked; no
  `FORK_IN_PROGRESS` was seen.
- Revocation through hoard: git 200 and LFS 200 before; 404 for an id that is not the
  repo's; 200 to revoke; git 403 and LFS 403 right after; the listing then shows
  `revoked`.
- Deletion: 200 with 1 R2 object deleted, R2 HEAD 404 for that object, Artifacts stops
  serving the repo within the poll, and a second DELETE answers 200 with 0 objects.

### Integration test against the deployed hoard (2026-11-08)

After `void deploy` with `ADMIN_TOKEN` and `ARTIFACTS_API_TOKEN` set as Worker secrets,
`PROXY=https://hoard.<subdomain>.workers.dev BIG_MB=5 bash scripts/b2-integration.sh`:
46 of 46 passed, including every admin step (refusals, create and 409, minting,
revocation with the ownership check, deletion with 1 R2 object removed and a harmless
second delete). Artifacts stopped serving the deleted repo within the 30 second poll
(info/refs 403).

A first deployed run failed 35 of 46 because the `ADMIN_TOKEN` in the local `.env`
(which the script loads) was not the Worker's value: every authenticated admin call got
401, so no repo was created and nothing needed cleaning up. Fixed by syncing the two
values. The script keeps running after a failed setup, so one setup failure shows as
many failed checks.

### wrangler could not create repos on this account (2026-11-08)

`scripts/create-repo.sh` (then using `wrangler artifacts repos create`) failed with
`Authentication error [code: 10000]` on `POST .../artifacts/namespaces/test/repos`, while
the same wrangler login's memberships call succeeded and listed the user as Super
Administrator. The login can see two accounts. Not investigated further: the script now
calls the REST API with `ARTIFACTS_API_TOKEN` instead (DECISIONS), and created
`test/template` that way.

### What it means

- The REST API behaves as documented for every call the admin routes make. Errors use the
  v4 envelope with useful messages (`repo already exists`, `Repository not found`,
  `ttl must be between ...`), which hoard passes on for 400, 404 and 409.
- Token revocation is namespace-wide by id, so hoard checks the id against the repo's
  token list first. Otherwise `DELETE /admin/repos/a/x/tokens/<id of a token of repo y>`
  would revoke y's token.
- Deleting is idempotent on both sides (Artifacts answers 202 for a deleted repo, R2
  answers 204 for a missing object), so repeating an admin DELETE finishes a partial one.
- Flagged tradeoff (delete window): for a few seconds after the delete, an existing write
  token can still push, and git-lfs can still upload. Objects uploaded in that window,
  after hoard has listed the prefix, stay in R2 as orphans. hoard does not wait or check
  again (simple over clever). The README tells operators to repeat the DELETE a minute
  later if anyone may have been pushing. Revoking the repo's tokens first would close the
  window completely, but costs one Artifacts operation per token.

## B8: fork support

Date: 2026-11-21. Probes: `scripts/b8-copy-probe.ts` (CopyObject and `start-after` with
hoard's R2 key), `scripts/b8-big-copy-probe.ts` (one large copy). Integration:
`scripts/b2-integration.sh` steps 10 and 12, run against local `vp dev` with the real
Artifacts namespace `test` and the R2 bucket. Every throwaway repo (`lfsx-test-b2-<t>`,
`-fork`, `-rest`) and R2 prefix (`test/lfsx-test-b8-*`) was deleted by the scripts;
checked afterwards: the namespace holds only `template`, `lfsx-test-seed` and `test`, and
no `test/lfsx-test-b*` keys remain. Nothing to add to the resources table.

Decision taken with the maintainer before building: forks get copies of their parent's
LFS objects; hoard never looks objects up in a parent at download time (R7 hazard: a
deleted parent's name can be reused). Forks made outside hoard get the same copy through
an operator route, `copy-from-parent`.

### Sources

- R2 limits page (developers.cloudflare.com/r2/platform/limits/, read 2026-11-21): the
  single-request upload limit is 4.995 GiB, and footnote 3 says it applies to "uploading
  a file via one request, uploading a part of a multipart upload, or copying into a part
  of a multipart upload". It names no separate limit for a whole-object CopyObject.
  Every object hoard stores came from one presigned PUT, so none is larger than 4.995
  GiB. A copy near that size was not tested (see below).
- R2 release notes: CopyObject and UploadPartCopy have been supported since 2022-11-08.

### R2 probe results (account redacted)

```
PUT parent/<oid a>, parent/<oid b> (with x-amz-checksum-sha256)  200, 200
CopyObject parent -> fork (x-amz-copy-source: <bucket>/<key>)   200 <CopyObjectResult><ETag>..</ETag><LastModified>..</LastModified>
CopyObject again onto the existing destination                  200 (same ETag, new LastModified)
CopyObject with a leading "/" in the copy source                200
CopyObject of a missing source                                  404 <Code>NoSuchKey</Code>
HEAD fork copy, x-amz-checksum-mode: ENABLED                     200 content-length=7, no x-amz-checksum-sha256 header
GET fork copy                                                    200 "probe a"
ListObjectsV2 prefix=parent/ start-after=parent/<smaller oid>    200, only the larger key
largest Phase 1 object (test/test/, 100 MiB) copied              200 in 3,413 ms; HEAD content-length 104857600
```

Local timings include the round trip from the maintainer's machine; small copies took
about 1.2 s each from there. Deployed timings were not measured.

### Integration results (local `vp dev`, `BIG_MB=5`)

First run: 57 of 58 passed. The failure was the check "copy-from-parent on a repo that is
not a fork: 409". It got 200, because every repo made by `POST /admin/repos` is itself a
fork of `template`, so its `source` is `artifacts:test/template` and hoard copied the
template's LFS objects (none). Fixed in hoard: `copy-from-parent` answers 409 when the
parent is the template. Second run: 58 of 58 passed. The B8 checks:

- `POST /admin/repos/test/<repo>/fork {name, ttl}`: 201, `parent` is the repo, write
  token, 1 object copied, `more_objects_remaining: false`.
- The hoard-made fork: fresh clone, `git lfs pull`, checksum matches.
- `copy-from-parent` on a repo created from the template: 409.
- A fork made with the REST API directly (`POST .../repos/<repo>/fork`): 201. With a read
  token minted through the admin route, its LFS download batch answers a per-object 404
  for the big file. `copy-from-parent`: 200, `parent` read from `source`, 1 object
  copied. Then fresh clone, `git lfs pull`, checksum matches.
- `copy-from-parent` with `start_after: "not-an-oid"`: 400.
- After the parent was deleted (repo and R2 prefix): both forks still clone fresh, pull
  their LFS files and match the checksum. Both then deleted through the admin route.

Not exercised against the real services: the per-call cap of 1,000 copies and the
`start_after` resume path (unit tests only; the real `start-after` behaviour is in the
probe above), and the failure messages after a partial fork.

### Integration results after the pnpm and Void 1.12.2 upgrade (2026-12-03)

`scripts/b2-integration.sh` with the default 50 MB large file, Void 1.12.2, Vite+ 1.8.0:

- Local (`pnpm run dev`): 58 of 58 passed.
- Deployed (`https://hoard.<subdomain>.workers.dev`, right after `pnpm run deploy`): 58
  of 58 passed. This is the first recorded production run of the B8 checks. The
  hoard-made fork copied 1 object (the 50 MB file) and its fresh clone with
  `git lfs pull` took 7 s, the same as locally. The script does not time the copy call
  itself, so the deployed copy time is still not measured separately.

### What it means

- R2 copies objects server side with hoard's existing S3 key and aws4fetch path. No new
  permission or dependency is needed.
- Copying onto an existing key is accepted and leaves the same bytes, so repeating a copy
  is safe. It refreshes LastModified, which only makes an object look newer to a future
  garbage collector with a grace period (R8).
- A copied object does not report the SHA-256 checksum the original was uploaded with.
  Nothing in hoard reads it after upload, so this does not matter now.
- Copy time grows with object size (3.4 s for 100 MiB from local dev). hoard copies one
  object at a time and stops at 1,000 per call, so a call with many large objects can
  still take minutes. Flagged: if this turns out too slow in production, the options are
  a lower cap or copies in parallel; neither was built (AGENTS.md: no clever
  concurrency).
- Cost: each copy is one R2 Class A operation, and the fork's copies are stored, and
  billed, separately from the parent's.

## R8: garbage collection design

Date: 2026-12-05. Design only: no deletion code, no deploy, and no Cloudflare resources
created or changed (nothing to add to the resources table). Evidence comes from hoard's
own code and earlier findings, a local git-lfs experiment (`scripts/r8-lsfiles.sh`, no
network), the git and git-lfs manuals shipped with git 2.53.0 and git-lfs 3.7.1, and the
Cloudflare docs. The maintainer's decisions of 2026-12-05 (full mark and sweep, 14 day
grace, trash with a lifecycle rule, a scheduled run) are recorded under "Decisions" at
the end and folded into the recommended approach.

Updated 2026-12-05 after the maintainer's review of PR #3 ("LGTM GO"): the reference
policy, the batch change, the conditional delete probe, 30 day trash retention, a
separate `GC_TOKEN` and trash for repo deletion are all accepted. The scheduled mark step
must not run on GitHub Actions, because that adds a provider and hoard has to stand
alone on Cloudflare. "Where the scheduled run happens" below is rewritten as a
Cloudflare-only design, with new open questions at the end. SPEC D5 is settled except
for those.

### Sources

- git-lfs 3.7.1 `git lfs help ls-files`: `--all` "inspects the full history of the
  repository ... This will include previous versions of LFS objects that are no longer
  found in the current tree". `--json` gives "a stable json format for scripts".
- git-lfs 3.7.1 `git lfs help pre-push`: the hook reads the pushed ref range and pushes
  the LFS objects of those commits to the LFS API; for a new branch "the list of Git
  objects will be all of the Git objects in this branch"; deleting a branch uploads
  nothing. `git lfs help push`: `--object-id` uploads named oids without any Git push.
- git 2.53.0 `githooks.adoc`, pre-push: "called by git-push and can be used to prevent a
  push from taking place". So LFS uploads finish before Git sends the pack, and the push
  can still fail or be refused afterwards.
- R2 object lifecycles (developers.cloudflare.com/r2/buckets/object-lifecycles/, updated
  2026-10-26): rules can expire objects by age under a prefix; objects are "typically
  removed within 24 hours" of expiry; every bucket has a default rule that aborts
  multipart uploads seven days after they start.
- R2 bucket locks page: `DeleteObjects` (multi-object delete) is supported, and R2
  evaluates `If-Match` and `If-None-Match` on writes. No page found that says whether a
  single `DeleteObject` honors `If-Match` or `If-Unmodified-Since` (searched 2026-12-05).
  Not relied on below; B9 can probe it.
- Workers limits page: CPU time 30 s by default on Workers Paid, raisable to 5 minutes;
  10,000 subrequests per invocation (FINDINGS B7).
- Artifacts REST API page: `GET /namespaces/:ns/repos` lists repos with `limit` and
  `cursor`. No REST route was found for reading Git objects, commits or refs (searched
  2026-12-05).
- Correction (review update, 2026-12-05): the Artifacts Workers binding page and
  `@cloudflare/workers-types` 5.20261201.1 (`ArtifactsRepo`) do have read methods:
  `log({ ref, limit, offset })` (first-parent chain only), `readCommit(hash)` (returns
  `treeHash` and `parents`), `readTree(hash)` (immediate children: name, mode, hash,
  type; no size), `readBlob(hash)` and `readFile({ ref, path })`. There is no method that
  lists refs. hoard cannot use the binding in production today: Void cannot deploy it
  (SPEC D9, still true at 1.13.0). See option D below.
- Cloudflare Containers docs (read 2026-12-05): limits page (instance types `lite` 1/16
  vCPU, 256 MiB, 2 GB disk; `basic` 1/4 vCPU, 1 GiB, 4 GB; `standard-1` 1/2 vCPU, 4 GiB,
  8 GB; image size up to the instance disk; 50 GB image storage per account); pricing
  page (billed per 10 ms while running; Workers Paid includes 25 GiB-hours of memory,
  375 vCPU-minutes and 200 GB-hours of disk a month; memory and disk are billed on the
  provisioned size, CPU on active use); FAQ ("cold starts can often be in the 1-3 second
  range", depending on image size; no fixed maximum runtime); local development guide
  ("ensure that a Docker-compatible CLI tool and engine are installed and running");
  image management (`wrangler deploy` with a Dockerfile "builds your container image
  locally using Docker, then pushes it"; an image reference in the Cloudflare registry
  is used as is); outbound traffic page (a Durable Object can intercept a container's
  HTTP and HTTPS requests and add credentials, `enableInternet` defaults to false).
- Cloudflare Sandbox docs (read 2026-12-05): a Linux sandbox is a Durable Object that
  starts a container; the instance stops after the inactivity timeout (up to 6 hours),
  on `destroy()`, when its main process exits, or on a platform event; "Cloudflare does
  not guarantee that an instance runs for a set time". The managed image
  `cloudflare/debian-trixie` is Node.js 24 on Debian Trixie slim, with no git.
- Workers limits page (read 2026-12-05): a Cron Trigger invocation has a 15 minute wall
  time limit, and up to 5 minutes of CPU (30 s by default) for intervals under an hour.
- Void 1.13.0 docs in `node_modules/void/docs/`: `guide/jobs.md` (cron jobs in `crons/`,
  `export const cron`, `defineScheduled`); `guide/sandboxes.md` (`getSandbox(id,
  options)` from `void/sandbox`, `run(argv, { env, signal, cwd })`, `files`,
  `destroy()`; `inactivityTimeoutMs` default 10 minutes; `enableInternet` default false;
  "Run Docker for local development and direct deployments that build an image";
  `sandbox.image` in `void.config.ts` takes a Dockerfile or a Cloudflare registry
  reference; custom images must include the `sandbox-shim` binary from the
  `cloudflare/sandbox` image matching Void's Sandbox SDK; the deploy token needs
  Containers: Edit). Void's sandbox API has no outbound intercept option. Code read:
  Void's pinned-secrets uploader (`bindingsFromOutput` in `dist/deploy-*.mjs`) handles
  `durable-object` bindings, and the deploy step has sandbox container handling, so the
  R7 blocker (no `artifacts` case) does not obviously apply. Not tested.
- hoard code: the upload batch answers "no actions" when R2 already holds the oid with
  the same size (`server/services/lfs.ts`, `buildBatchResponse`); uploads are one
  presigned PUT with a signed SHA-256 checksum (FINDINGS B1); repo deletion lists the
  prefix and deletes every object (`deleteRepoObjects`); fork copies stop with an error
  on the first failed `CopyObject` (`copyRepoObjects`).

### Local experiment: what `git lfs ls-files --all` sees on a mirror clone

`scripts/r8-lsfiles.sh` builds a local bare "server" repo, pushes LFS pointers in six
situations (objects stay local; only pointers move), deletes one branch on the server,
then runs `git lfs ls-files --all --long` in a fresh `git clone --mirror`:

```
refs on mirror:
  refs/heads/main
  refs/heads/side
  refs/tags/v-tag
V1    --all:yes   first version of f.bin, overwritten, only in history
V2    --all:yes   second version, file later removed, only in history
SIDE  --all:yes   only on branch "side"
TAG   --all:yes   only on a tag whose branch was deleted
GONE  --all:no    only on a branch deleted on the server before the mirror clone
CUR   --all:yes   in the current tree of main
```

A follow-up pushed the "gone" commit to `refs/custom/x` and fetched `+refs/*:refs/*`:
`--all` then reported GONE again, so it scans every ref the mirror holds, not only heads
and tags. It works in a bare repo and needs only pointer blobs, not LFS content.

What it means: a mirror clone plus `git lfs ls-files --all` gives exactly "every LFS oid
referenced by any commit reachable from any ref". It cannot see commits that no ref
reaches (a deleted branch, history replaced by a force push), because Git does not
send unreachable objects to a clone. Whether Artifacts keeps such commits internally
does not matter: hoard cannot read them.

### What becomes garbage

| Kind                                                                                   | How it happens                                                                                                                          | Today                                   |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| G1. Objects of a deleted repo                                                          | `DELETE /admin/repos/...` deletes the prefix (B7)                                                                                       | Handled                                 |
| G2. Late uploads to a deleted repo                                                     | Uploads in the few seconds Artifacts still accepts the old token after the delete (FINDINGS B7), after hoard listed the prefix          | Orphaned; README says repeat the DELETE |
| G3. Uploads whose commit never arrived                                                 | Pre-push uploads, then the push fails or is refused (non-fast-forward, 64 MiB pack limit, revoked write check); or `git lfs push` alone | Kept forever                            |
| G4. Objects only reachable from deleted branches or rewritten history                  | Branch deleted, force push, history rewrite (`git lfs migrate`, filter-repo)                                                            | Kept forever                            |
| G5. Objects a fork copied but never references                                         | `copy-from-parent` copies every parent object, including ones the parent added after the fork point                                     | Kept forever                            |
| Not garbage sources: partial uploads, corrupt objects, objects shared through a parent | Uploads are single PUTs (no multipart, so nothing half-written), R2 checks the signed SHA-256, and forks never read a parent (D7)       | n/a                                     |

Old versions of a file that are still in reachable history are not garbage under any
option below; they are what LFS is for.

### Options compared

| Option                                   | Frees                       | Risk of deleting a needed object                  | Cost and effort                                                     |
| ---------------------------------------- | --------------------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| (a) Never delete (v1)                    | nothing                     | none                                              | none; storage grows (R2 $0.015 per GB-month above 10 GB)            |
| (b) Delete a repo's prefix with the repo | G1 (built in B7)            | none beyond deleting the repo itself              | built                                                               |
| (b+) (b) plus an orphan-prefix sweep     | G1, G2                      | low: prefixes with no repo, behind a grace period | small: list repos, list top-level prefixes                          |
| (c) Mark and sweep inside live repos     | G2, G3, G4 (per policy), G5 | real unless the races below are closed            | an operator script, a new admin route, a change to the upload batch |

### The races, and how to close them

Mark and sweep reads the references at time R, lists R2, and deletes at time D. Three
races matter. Downloads are not one of them: a download only needs objects that are
referenced, and referenced objects are never candidates. (A user who checks out a commit
the server no longer reaches, from an old local clone, can get a 404. That is the
reference policy working as chosen, not a race.)

1. Upload before push (G3 in reverse). git-lfs uploads in pre-push, then Git sends the
   pack. Between them the object is unreferenced. A grace period on R2 `LastModified`
   covers this: never delete an object younger than the grace period. It also covers a
   refused push that the user fixes and retries later, if they retry within the grace.
2. Dedupe answer for an old unreferenced object (the important one). Example: a file was
   on a branch that was deleted months ago; the user restores it on a new branch. The
   batch finds the old object in R2 with the right size and answers "no actions", so
   git-lfs uploads nothing. If the sweep deletes the object before the push lands, the
   server ends up with a commit whose LFS object is gone. The grace period does not help,
   because the object is old. Nobody is told; the user notices only when someone else
   fails to download it. It can be repaired with `git lfs push --all origin` from a clone
   that has the file, which reuploads missing objects.
   Proposed fix, inside hoard's upload batch: answer "exists" only for objects younger
   than a refresh age (grace minus 1 day). For an older object, answer with an upload
   action as if it were missing. git-lfs then uploads it again, which resets
   `LastModified`, so the sweep's age check protects it. Cost: rare reuploads of old
   objects (git-lfs only sends oids the remote's refs do not already reach), one PUT
   each. No new storage, no new state.
   Why it is safe: if the batch at time T saw the object younger than grace minus 1 day,
   it is still younger than the grace at any delete before T plus 1 day. So every push
   that lands within a day of its batch is safe, and pushes land seconds after their
   batch.
3. Upload during the sweep. The sweep's R2 listing at time L says an object is old. A
   user then reuploads it (race 2's fix, or a plain upload after an earlier sweep) and
   pushes. The sweep deletes the fresh copy using its stale listing. Close it by
   checking the age again with HEAD immediately before each DELETE, and by stopping
   deletions if a run lasts longer than one hour (so the "1 day" margin above holds).
   A HEAD followed by a DELETE still leaves a window of milliseconds. Closing it fully
   needs a conditional delete (`If-Unmodified-Since`), which R2's docs do not mention
   for DeleteObject; B9 can probe it with a throwaway object. Flagged below.

Fork copies: a sweep of a parent can delete an unreferenced object while a fork copy of
the same parent is running; `copyRepoObjects` then stops with a 502 on the 404. The
object was unreferenced in the parent, so the fork does not need it, but the operator
has to rerun `copy-from-parent`. B9 should make the copy skip a source that is gone
(`NoSuchKey`) and count it, rather than fail. Copies refresh `LastModified` on the
destination (FINDINGS B8), so a fresh fork is fully protected by the grace period.

### Grace period

Decided (2026-12-05): 14 days by R2 `LastModified`, with the batch refresh age at 13 days.
The reasoning that led to the proposal:

- The grace only has to cover the gap between an upload and its commit landing: seconds
  normally; hours to days when a push is refused (non-fast-forward, 64 MiB pack limit)
  and the user returns to it after a weekend or a holiday; `git lfs push` used to seed
  objects ahead of a commit.
- Keeping garbage longer is cheap: 14 days of 100 GB of garbage is about $0.70 at R2
  Standard prices. Deleting too early can lose the only server copy.
- The roadmap's example of 7 days is the floor. 14 days covers a two-week absence
  between a refused push and its retry. Longer only delays reclaiming space.
- Because R2 cannot backdate `LastModified`, tests need the grace as a parameter. The
  code should refuse a grace below 1 day unless a test flag is set.

### What counts as a reference

Two policies are possible through Git:

- All refs and all reachable history (recommended): every oid that `git lfs ls-files
  --all` reports on a mirror clone. Old versions stay while any ref reaches them.
  Deleting a branch or force-pushing frees that branch's unique objects after the grace
  period.
- Only the tips of refs (the current tree of each branch and tag): frees old versions as
  well. Rejected: `git checkout <old commit>` and `git lfs fetch --all` would 404, which
  breaks LFS's normal promise that history is complete.

"Keep everything that was ever referenced, even after a force push" is not available
without hoard recording references itself at push time (a hook on receive-pack, which
hoard does not have and would need new state). An operator who wants old history kept
can tag it before rewriting.

### Recommended approach (updated with the 2026-12-05 decisions)

(b+) and (c) together, with the three race fixes, run on a schedule, moving candidates
to `.trash/` instead of deleting them, dry run by default:

1. Upload batch change (in hoard): answer "exists" only for objects younger than the
   refresh age (13 days); otherwise hand out an upload URL. Small, unit-testable, ships
   before any sweep runs. Without it, (c) is not safe. (Accepted in review.)
2. The mark step, per repo: mint a 10 minute read token, `git clone --mirror` into a
   temporary directory, then `git lfs ls-files --all --json` for the referenced oids.
   Only this step needs git and git-lfs. It runs in two places with the same shell
   script (`scripts/gc-mark.sh`, which prints one oid per line):
   - Scheduled: inside a Cloudflare Sandbox (a container) that hoard's own Worker starts
     from a Void cron job (see "Where the scheduled run happens"). The Worker does
     everything else in process, through the same services as the routes below.
   - By hand: `scripts/gc.ts` on an operator's machine, which runs `gc-mark.sh` locally
     and calls the GC admin routes with `GC_TOKEN`. Useful for a dry run before
     enabling the schedule, and for one repo after an incident.
3. The sweep, per repo (a service in `server/services/`, also exposed as GC admin
   routes): list the repo's objects (key, size, `LastModified`) and compute candidates:
   unreferenced and older than 14 days. Dry run (the default) only reports them. In
   sweep mode, per oid: HEAD the object and skip it if it is now younger than 14 days
   (race 3); `CopyObject` it to `.trash/<namespace>/<repo>/<oid>`; then DELETE the
   original. If the copy fails, the original is left in place (fail closed). At most
   1,000 oids per route call. Every move is logged (oid, size, `LastModified`, never a
   token). Also report orphan prefixes (G2): R2 prefixes under a namespace with no repo
   of that name, moved to trash under the same 14 day rule.
4. A run stops sweeping after one hour (the cron run is capped at 15 minutes anyway),
   and never sweeps a repo whose mirror clone or `ls-files` failed (no reference list
   means no candidates).
5. An R2 lifecycle rule on the bucket, prefix `.trash/`, expires objects after 30 days
   (accepted in review). R2 removes them "typically within 24 hours" after that
   (lifecycle docs). The rule is a bucket setting: the operator adds it with
   `wrangler r2 bucket lifecycle add` before the first real sweep, after confirming the
   prefix is exactly `.trash/` (a rule with no prefix would expire every LFS object).
6. Restoring is an operator action: copy `.trash/<namespace>/<repo>/<oid>` back to
   `<namespace>/<repo>/<oid>`. B9 adds an admin route or a README recipe for it.
7. Repo deletion (`DELETE /admin/repos/...`, B7) moves the repo's objects to
   `.trash/<namespace>/<repo>/` with the same copy-then-delete step instead of deleting
   them (accepted in review), so an accidental delete is recoverable on the LFS side for
   30 days. The Git side is gone either way. Cost: one Class A operation per object.

#### Why `.trash/` and not `trash/`

R2 keys start with the namespace. `trash` is a valid Artifacts namespace name (letter or
digit first, SPEC 6), so objects of a namespace called `trash` would live under
`trash/<repo>/<oid>`, and a lifecycle rule on `trash/` would expire them. A leading `.`
is not allowed in a namespace (`server/names.ts`), so `.trash/` can never collide with
repo data. This follows the decision to use a trash prefix; only the spelling differs.

#### Where the scheduled run happens

Rewritten after the review: the mark step must run on Cloudflare only, with no GitHub
Actions or other outside provider. It needs git and git-lfs, which a Worker cannot run
(Workers have no processes or disk).

| Option                                                                                                | Cost per month (20 repos, weekly)                                                  | Limits that matter                                                                                                                                                       | Cold start                                                                | How it reads Artifacts                                                                                                                      | Testing locally without Docker                                                                                                                  |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| A. GitHub Actions scheduled workflow                                                                  | n/a                                                                                | n/a                                                                                                                                                                      | n/a                                                                       | n/a                                                                                                                                         | n/a. Rejected in review: adds a provider.                                                                                                       |
| B1. Void Sandbox (Cloudflare Container) with a custom image, started by a Void cron job (recommended) | About $0 extra: inside the Workers Paid included Containers usage (estimate below) | Cron run: 15 min wall time. Instance `basic`: 1 GiB memory, 4 GB disk (Artifacts repos are capped at 1 GB). Image up to the disk size; 50 GB image storage per account   | 1-3 s typical per the docs; plus image pull on first start. Measure in B9 | The Worker mints a 10 minute read token per repo and passes it to the command as an environment variable; the token never leaves Cloudflare | `gc-mark.sh` runs on any machine with git and git-lfs. Worker side: unit tests with a fake sandbox. The real container needs Docker or a deploy |
| B2. As B1, but the default managed image, installing git and git-lfs with `apt-get` on each run       | As B1, plus a minute or so of instance time per run                                | As B1. Each run depends on Debian package mirrors being up, and package versions float                                                                                   | As B1, plus the package install (tens of seconds)                         | As B1                                                                                                                                       | As B1. No image to build, so no Docker is ever needed to deploy                                                                                 |
| C. A JavaScript Git client (isomorphic-git) inside the Worker                                         | Workers only                                                                       | 128 MB memory for an in-memory clone; 30 s CPU by default; pack parsing is CPU heavy                                                                                     | none                                                                      | Git over HTTPS with a read token                                                                                                            | Yes. Rejected: new dependency, and it reimplements what git and git-lfs already do (SPEC section 2)                                             |
| D. Walk history in the Worker with the Artifacts binding read methods                                 | Workers only, plus Artifacts operations per read if reads are billed (unknown)     | No method lists refs (would need the `info/refs` advertisement). Tree entries have no size, so every distinct blob in history is read to find pointers. Subrequest limit | none                                                                      | The binding, no token                                                                                                                       | Yes, with the local Artifacts binding. Blocked: Void cannot deploy the binding (SPEC D9)                                                        |
| E. Dynamic Workers                                                                                    | Workers only                                                                       | JavaScript, Python or WebAssembly only, no git binary                                                                                                                    | none                                                                      | as C                                                                                                                                        | Same problem as C                                                                                                                               |

Recommended: B1. It reuses `git lfs ls-files --all`, whose behavior the local
experiment above proved, needs no new npm dependency (`void/sandbox` ships with Void),
and keeps every credential inside Cloudflare. B2 is the fallback if building and pushing
an image is not acceptable. D is worth revisiting if Void learns to deploy the binding,
because it would remove the container, but it reimplements reachability and pointer
detection, and its read costs are unknown.

How B1 would work (for B9):

1. `crons/gc.ts` (Void cron job, weekly, for example `0 3 * * 0`). It lists the repos of
   each namespace through the existing REST service, in a random order each run.
2. For each repo, it mints a 10 minute read token (existing service), then runs
   `sandbox.run(["/usr/local/bin/gc-mark", remoteUrl], { env: { GC_READ_TOKEN },
   signal: AbortSignal.timeout(5 * 60 * 1000) })` on `getSandbox("gc")`. The script sends
   the token to git through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0=http.extraHeader` and
   `GIT_CONFIG_VALUE_0`, so it never appears in a command line or a log, clones the
   Artifacts remote with `--mirror` into a fresh directory, prints the oids from
   `git lfs ls-files --all --json`, and removes the directory. A non-zero exit means no
   sweep for that repo.
3. The Worker parses the oids and calls the sweep service in process (dry run unless a
   sweep setting is on; see open question 9). No `GC_TOKEN` is involved in the scheduled
   path.
4. It stops starting new repos after 10 minutes, so the run ends inside the 15 minute
   cron limit. The random order means repos that do not fit this week are likely to be
   reached next week. If B9 measures that a full pass does not fit, the next step is a
   small per-repo "last run" marker under `.gc/` in R2 (not a namespace, so it can never
   collide with repo data, and outside the `.trash/` lifecycle rule).
5. At the end it calls `sandbox.destroy()`, so the instance stops billing at once.

The image (`sandbox/Dockerfile`): Node.js on Debian Trixie slim (the base Void's guide
shows), `git`, `git-lfs` and `ca-certificates` from Debian, the `sandbox-shim` binary from
the `cloudflare/sandbox` image matching Void's Sandbox SDK version, and `gc-mark.sh`.
Base images are pinned by digest, as Void requires for registry references. Building it
needs Docker once per image change. It is then pushed to the account's Cloudflare
registry, and `sandbox.image` in `void.config.ts` points at the digest-pinned reference,
so an ordinary `pnpm run deploy` does not build anything (Void guide: a registry
reference is used as is). Whether `void deploy` then really runs without Docker is
open question 7.

Internet access: Void's sandbox API has no outbound intercept, so the container needs
`enableInternet: true` to reach the Artifacts Git endpoint. The risk is small (it runs
only hoard's image and script, with argv rather than a shell, and repo names checked by
`server/names.ts`), but it is wider than needed. Open question 8.

Estimate for B1: 20 repos at about 1 minute each (clone and `ls-files`), weekly, is
about 87 instance-minutes a month. On `basic` that is about 1.5 GiB-hours of memory (25
included), at most 22 vCPU-minutes (375 included) and about 6 GB-hours of disk (200
included). Ten times the repos still fits. The Durable Object behind the sandbox and the
cron invocation are a few requests and minutes of duration, inside the Workers Paid
allowance. Egress is small (the clone is ingress). Image storage counts against the
50 GB per account limit; the pricing page does not list a price for it (open question
10). So the budget line for the scheduled run is about $0 above the existing $5 Workers
Paid plan at G1 volumes, to be confirmed with the dashboard after the first runs.

Credential: decided in review, a separate `GC_TOKEN` (made with `pnpm run secrets gen
GC_TOKEN`), accepted only by the GC admin routes (list objects, dry run report, sweep,
restore) and not by repo create or delete. With B1 it is needed only for operator runs
of `scripts/gc.ts`; the scheduled path calls the services in process. The only
credential that enters the container is one 10 minute read token for one repo.

Flagged tradeoff (simplicity versus correctness), after the decisions:

- The full mark and sweep frees G3 to G5 but needs all three race fixes, and still has a
  window of milliseconds between the HEAD and the copy in race 3 unless R2 supports
  conditional deletes (question 3). With trash, the worst case is no longer a lost
  object: an object a push needed sits in `.trash/` for 30 days, where the operator can
  restore it (or `git lfs push --all origin` from any clone that has it reuploads it).
- GO condition 3 (hoard holds no data that exists nowhere else) makes the residual risk
  smaller still: every LFS object should also exist in at least one user's clone.
- Trash costs one Class A operation per moved object and 30 more days of storage for
  each. Both are small at G1 volumes.

### Cost and limits

- Artifacts: per repo per run, one `token_create` and one `pull` (the mirror clone),
  plus one `namespace_list`-type call for the repo list (FINDINGS B5 event types). For 20
  repos run weekly: about 170 operations a month, under 2% of the 10,000 included.
- R2: listing is a Class A operation per 1,000 keys; HEAD is Class B; each move is one
  `CopyObject` (Class A) plus a free DELETE; lifecycle expiry deletes are free. For
  10,000 objects with 1,000 candidates: 10 list calls, 1,000 HEADs and 1,000 copies,
  well inside the free tier. Trash storage: garbage is kept about 31 extra days.
- Workers: each admin call stays under 10,000 subrequests if the sweep route takes at
  most 1,000 oids (HEAD, copy and DELETE are 3 subrequests each) and the list route
  returns 1,000 keys per call with a cursor. Both are I/O bound, far from 30 s of CPU.
  Copies of large objects take seconds each (FINDINGS B8: 3.4 s for 100 MiB from local
  dev), so the script should send smaller batches when objects are large.
- Containers (option B1): about $0 above Workers Paid at G1 volumes (estimate under
  "Where the scheduled run happens"). The mirror clones hold pointers only, and
  Artifacts repos are capped at 1 GB, so the `basic` instance's 4 GB disk is enough.

### How B9 is tested

- Unit tests: oid parsing from `ls-files --json`; candidate selection (referenced, young,
  old, malformed keys); the batch refresh rule at the boundary ages; dry run moves
  nothing; the sweep route skips an object that became young, copies before it deletes,
  and leaves the original when the copy fails; trash keys are always under `.trash/`;
  the minimum grace check; the copy route skipping a missing source; the `GC_TOKEN`
  route limits.
- Integration (extend `scripts/b2-integration.sh`, with the grace set to seconds by the
  test flag): in a throwaway `lfsx-test-b2-*` repo, push A on main (kept), push B on a
  branch that is then deleted (candidate), upload C with `git lfs push --object-id`
  and never push a commit (candidate), and keep D on a tag (kept). Then:
  dry run lists exactly B and C and moves nothing; `--sweep` moves B and C and logs
  them; R2 HEAD of B and C under the repo prefix is 404 and under `.trash/` is 200; A
  and D are untouched; a fresh clone with `git lfs pull` passes its checksums. Restore
  B from trash and download it again. Race 2: push B again on a new branch after its
  object turned old: the batch must hand out an upload URL, and the next sweep keeps it.
  Clean up the test's `.trash/` keys at the end (the lifecycle rule is not tested by
  waiting 30 days; its configuration is checked with `wrangler r2 bucket lifecycle
  list`).
- Orphan prefix: delete a repo, upload into its prefix directly with the R2 key, confirm
  the sweep reports it and moves it to trash after the grace.
- Mark script without Docker: `scripts/gc-mark.sh` against local bare repos (as in
  `scripts/r8-lsfiles.sh`), on any machine with git and git-lfs, including CI.
- Cron handler without Docker: unit tests with a fake `getSandbox` that returns canned
  `gc-mark` output, a failing exit code, and a timeout; check that a failed repo is
  never swept, that the 10 minute budget stops new repos, that the token is passed only
  in `env`, and that `destroy()` is always called.
- Real container: needs either Docker running locally for `void dev` (ask the
  maintainer first) or a deploy. After the maintainer agrees to deploy, trigger one
  scheduled run in dry-run mode against production (for example through a temporary
  cron schedule or a GC admin route that runs the same handler) and read its log
  before turning sweeping on.

### Decisions (maintainer, 2026-12-05)

- Build the full mark and sweep (c), together with the orphan-prefix sweep (b+).
- Grace period: 14 days by R2 `LastModified` (batch refresh age 13 days).
- Move candidates to a trash prefix and let an R2 lifecycle rule do the final delete,
  instead of deleting outright. Spelled `.trash/` (see above).
- Run it on a schedule.

From the review of PR #3 (2026-12-05, "LGTM GO"):

- Reference policy: all refs and all their reachable history.
- Accept the upload batch change (objects older than 13 days are uploaded again).
- Probe a conditional R2 `DeleteObject` in B9 with a throwaway `lfsx-test-` object.
- Trash retention: 30 days.
- A separate `GC_TOKEN`, not `ADMIN_TOKEN`.
- Repo deletion (B7) also moves objects to `.trash/`.
- No GitHub Actions for the scheduled run: hoard must stand alone on Cloudflare. A
  Cloudflare-only runner is recommended above (option B1, a Void Sandbox started by a
  Void cron job), pending the open questions below.

### Open questions for the maintainer

Questions 1 to 6 of the first draft are answered (see "Decisions"). New ones from the
Cloudflare-only redesign follow. The operator accepted the recommended answer to each of
questions 7 to 11 on 2026-12-06 (B9 below, DECISIONS 2026-12-06).

7. Building the sandbox image needs Docker once per image change (and Docker stays off
   on the maintainer's machine). Is it acceptable to start Docker for that one build and
   push (`wrangler containers push`), with `void.config.ts` pointing at the digest-pinned
   registry reference so normal deploys need no Docker? B9 must confirm that `void
   deploy` with a registry reference really skips Docker, and whether `void dev` needs
   Docker when `void/sandbox` is imported but no sandbox is started. If either answer is
   no, option B2 (managed image, `apt-get` at run time) avoids building an image at all.
8. Allow the GC container `enableInternet: true`? Void's sandbox API cannot restrict
   egress to the Artifacts host. The alternative is the raw `ctx.container` API with
   `interceptOutboundHttps`, which Void may not expose (B9 checks).
9. How is sweeping turned on for the scheduled run: a plain setting (for example a
   `GC_MODE` variable in `env.ts`, `report` by default and `sweep` when set), changed by
   a deploy? The first runs stay in report mode until the maintainer has read a report.
10. Budget: B1 is estimated at about $0 above the $5 Workers Paid plan (inside the
    included Containers usage). Containers need Workers Paid and a deploy token with
    Containers: Edit and Cloudchamber: Edit (Void guide), which hoard's current deploy
    credential may not have. Image storage price is not on the Containers pricing page.
    Confirm the plan and token, and check the dashboard after the first runs.
11. Weekly is the proposed schedule. Is a weekly run (or a different day and hour) what
    you want? The 14 day grace means a weekly run frees garbage 14 to 21 days after it
    becomes unreferenced, plus 30 days in trash.

## B9: garbage collection

Date: 2026-12-06. Built per FINDINGS R8; operator answers to questions 7 to 11 (default
recommendations) came through the coordinator. Nothing deployed, no cron, lifecycle rule
or container created in the cloud (the image push was approved).

### Evidence

- **Conditional DELETE probe** (`scripts/b9-conditional-delete-probe.ts`, throwaway key
  under `.trash/lfsx-test-b9-probe-<time>/`, deleted):
  - `DELETE` with `If-Unmodified-Since` a day before the object's `Last-Modified`: **204,
    object deleted**. R2 ignores the header on DeleteObject.
  - `DELETE` with `If-Match` a wrong ETag: **412 PreconditionFailed**, object kept. R2
    honors `If-Match` on DeleteObject.
  - Consequence: race 3 is **not closed**. A re-upload of the same bytes has the same
    ETag (MD5 of a single PUT), so `If-Match` cannot tell a fresh copy from the listed
    one. The sweep keeps the HEAD-before-move check (a window of milliseconds) and the
    copy-before-delete order. Flagged tradeoff: an object re-uploaded inside that window
    is in `.trash/` for 30 days and restorable (`POST /gc/repos/.../restore`, or
    `git lfs push --all` from any clone). Not worth the complexity of anything cleverer.
- **Q7, Docker.** `void dev` with `void/sandbox` imported (even only by a cron, even as a
  dynamic import) tries to prepare container images. On this Windows machine it stops
  with "Local development with containers is currently not supported on Windows", with
  Docker on or off; with a registry image it also asks for `CLOUDFLARE_API_TOKEN`.
  `dev.enable_containers: false` in the generated Cloudflare config is not honored by
  the Vite plugin. Workaround used: `void.config.ts` leaves `sandbox` out and narrows
  `inference.scanDirs` (no `crons/`) when the command is `dev`, so `pnpm run dev` starts
  without Docker and `/api/health` answers 200. `vp build` (not dev) writes the container
  (`containers` with the registry image, class `SandboxV1`) and the cron trigger
  (then `0 3 * * 0`, later changed to `0 3 * * SUN`, see the deploy below) into `dist/ssr/wrangler.json`, with no Docker involved. Not verified:
  `void deploy` itself (not run; no deploy approved). Docker was needed once, for
  `docker build` and `wrangler containers push`.
- **Image.** `sandbox/Dockerfile`: node:26.12.1-trixie-slim, git 2.47.3, git-lfs 3.6.1,
  `sandbox-shim` from `cloudflare/sandbox:1.0.3` (matches Void 1.13.0's SDK), `gc-mark`.
  533 MB, linux/amd64. Ran `gc-mark` inside it against a local bare repo: 2 oids from
  history. Pushed as `registry.cloudflare.com/<account>/hoard-gc:b9`, digest
  `sha256:aeede1e1ddad16fe55856d06cea441eff1777396e29ba24b452fb3a7d8c00dc7` (this is
  the digest in `void.config.ts`). The base image is by tag, not digest (Void's own
  Dockerfile does the same); the pushed image is what is pinned.
- **Q10, token.** `wrangler whoami` shows the OAuth login has `containers (write)` and
  `cloudchamber (write)`. The Workers Paid plan was not checked (assumed, as approved).
  Whether the credential `void deploy` uses is the same one is untested.
- **Q8.** Void's sandbox API has no outbound intercept; `getSandbox("gc", {
  enableInternet: true })` as approved.
- **Integration test** (`scripts/b9-integration.sh`, against `pnpm run dev` on real
  Artifacts and R2, grace 20 s): **43 of 43 pass**. Covers: `ADMIN_TOKEN` refused on
  `/gc/`, `GC_TOKEN` refused on `/admin/`; A on main, B on a deleted branch, C uploaded
  with `git lfs push --object-id` and never pushed, D on a tag only, E uploaded after
  the wait (young, unpushed); `gc-mark.sh` against the real Artifacts remote prints
  exactly A and D; the dry run lists exactly B and C and moves nothing; `--sweep` moves B
  and C (R2 404 under the repo prefix, 200 under `.trash/`), A, D, E untouched; a fresh
  clone pulls A and `git lfs fetch --all` passes; restore brings B back and it downloads
  with the right checksum; deleting the repo moves its 4 objects to `.trash/`; a late
  upload into the deleted repo's prefix is reported as an orphan and swept. Afterwards
  the test's prefixes were empty in R2.
- Not tested live: the upload batch's 13 day refresh (age cannot be set; unit tests cover
  12.99, 13 and 400 days), the weekly cron and the container (need a deploy), the
  lifecycle rule (not created).
- Trap found: a machine with a global `core.hooksPath` (the KIFF bot identity sets one)
  never runs git-lfs's pre-push hook, so pushes upload no LFS objects and the first run of
  the test failed on that. The script sets a local hooks path and `git lfs install
  --local` first.

### What was built

- `server/services/gc-policy.ts`: 14 day grace, 13 day refresh age, 1 day minimum grace,
  `.trash/` keys.
- `lfs.ts`: the batch answers "exists" only for a stored object of the same size that is
  under 13 days old.
- `gc.ts`: candidate selection, sweep (report or sweep mode, per-object HEAD recheck,
  copy then delete, stop on first failure, 1,000 per call, 1 hour limit), restore, repo
  discovery with orphan detection (only a 404 is "no repo"), and the `/gc/` routes behind
  `GC_TOKEN`.
- `admin.ts`: repo delete moves objects to `.trash/` (response field is now
  `objects_trashed`; the per-call cap went from 5,000 to 2,000 because each object is a
  copy and a delete); the fork copy counts a vanished source as `objects_missing`.
- `gc-run.ts` and `crons/gc.ts`: the weekly run with an injectable sandbox; `GC_MODE`.
- `scripts/gc-mark.sh`, `scripts/gc.ts`, `sandbox/Dockerfile`.
- 114 unit tests pass (`pnpm run check`).

### Flagged tradeoffs

- Reference list quality is the safety limit: an empty or truncated list makes every old
  object a candidate. Mitigations: the mark step must exit 0 and print only oids, the
  routes refuse a missing list, the default is a report, and trash is restorable.
- Orphan detection trusts Artifacts' 404 for "no such repo"; any other answer leaves the
  prefix alone.
- `pnpm run dev` cannot exercise the container or the cron (see Q7 above).

### Deploy (2026-12-06)

Operator approved the deploy; done with the secrets workflow (newsecret skill, same as
techstacks main).

- Plan and scopes: the account already runs Containers and Durable Objects (paparazzi's
  container app, coworkers' Durable Objects), which need Workers Paid; reading
  `/subscriptions` directly is refused (403) to the Cloudflare connector, so the plan was
  confirmed by that evidence rather than the billing page. The wrangler login has
  `containers (write)` and `cloudchamber (write)`; Void's own OAuth login (`void
  cloudflare status`: OAuth Token, the same account) deployed the container, so it has
  them too.
- **Container name clash.** `wrangler containers list` showed an existing application
  `void-sandbox-v1` (Void's default name), owned by `paparazzi_SandboxV1`. Container
  application names are unique per account, so hoard now sets `sandbox.containerName:
  "hoard-gc-sandbox"`. After the deploy both exist; paparazzi's was not modified (same
  `last modified` 2026-11-06).
- `GC_TOKEN`: `pnpm run secrets gen GC_TOKEN` (Infisical `prod:/hoard`), pushed by the
  deploy; copied from Infisical into the operator's `.env` files without printing.
  `GC_MODE` is not set anywhere, so it is `report`.
- Lifecycle rule on bucket `lfsx-test`: `trash-expiry`, prefix `.trash/`, expire after 30
  days (`wrangler r2 bucket lifecycle list` shows exactly that, next to the default
  multipart abort rule).
- `pnpm run deploy` refused first: the new Durable Object class `SandboxV1` (migration
  tag `void-sandbox-v2`, new class, no data) needs `void deploy --platform cloudflare
  --atomic`. The atomic deploy then published the Worker but Cloudflare refused the cron
  `0 3 * * 0` ("invalid cron string", code 10100): Cloudflare numbers weekdays 1 to 7
  from Sunday. Changed to `0 3 * * SUN` and deployed again: "1 cron job scheduled",
  container application `hoard-gc-sandbox` ready, `/api/health` 200. Docker happened to
  be running, but the deploy log shows no image build; whether `void deploy` works with
  Docker stopped is still untested.
- Dry run against production (`scripts/gc.ts`, local mark step, report route): 2 repos
  with objects, 13 objects, 12 referenced, 0 young, 1 garbage candidate:
  `test/test` oid `2daeb34e...` (3 bytes, last modified 2026-11-07), a leftover of the
  R4/R6 tests. Nothing moved. `test/lfsx-test-seed`: 2 objects, both referenced.
- Not yet seen: the scheduled run inside the container. The first one is Sunday
  2026-12-13 03:00 UTC, in report mode. There is no manual trigger on production
  without adding `CRON_SECRET` (Void's documented trigger), which was not done. Later found:
  the built Worker does not read `CRON_SECRET` (docs/ISSUES.md).

## Optional template (2026-12-06)

Evidence from `scripts/b2-integration.sh` run against `vp dev` on this machine (namespace
`test`, which has a template), 63 of 63 checks passed. The script's throwaway repos were
deleted by the script.

- `POST /admin/repos` without `template`: 201, `created_from: "template"`.
- `POST /admin/repos {"template": false}`: 201, `created_from: "blank"`. The blank repo
  answers `git ls-remote` through hoard with no refs (an empty repo), and
  `copy-from-parent` on it answers 409 (Artifacts gives it no `source`, as R7 found for
  any repo that is not a fork).
- `{"template": "no"}`: 400.
- The "template left out, namespace without a template" fallback was checked live after
  the deploy (below).

### Live check after the deploy (2026-12-06)

Deployed `1435a8b` with `pnpm run deploy`; `/api/health` answered 200. Then, against
production, in a throwaway namespace (tokens redacted):

```
GET  namespaces/lfsx-test-notemplate               404  "Namespace not found"
POST /admin/repos {namespace: lfsx-test-notemplate, name: lfsx-test-blank-<t>, ttl: 600}
                                                   201  created_from: "blank"
GET  namespaces/lfsx-test-notemplate               200  repo_count 1
GET  .../repos/lfsx-test-blank-<t>                 200  source: null, default_branch: "main"
git ls-remote through hoard                        exit 0, no refs
POST /admin/repos/.../copy-from-parent             409  "... is not a fork of a repo in ..."
DELETE /admin/repos/...                            200  repo_deleted, objects_trashed 0
DELETE namespaces/lfsx-test-notemplate (REST)      204
GET  namespaces/lfsx-test-notemplate               404
```

So the fork of the missing template answered 404, and `POST /repos` then created the
repo and, with it, the namespace that did not exist. Consequence: a mistyped
`namespace` in `POST /admin/repos` now makes a new namespace with a blank repo, where it
used to answer 404. Sending `"template": true` keeps the old strict behavior. Both the
repo and the namespace were deleted; nothing is left behind. Since changed: hoard now
refuses unknown namespaces ("Unknown namespaces" below).

### git-lfs uploads nothing when core.hooksPath is set globally

The first run failed every LFS check: pushes succeeded, but R2 held no object. A manual
batch upload and presigned PUT through the same local hoard returned 200, so hoard was
fine. The clone had no `pre-push` hook: the global `.gitconfig` sets `core.hooksPath` to
the GitHub Access Broker's hooks folder, which replaces `.git/hooks`, so git-lfs's
pre-push hook (which uploads the objects) never ran and git pushed only the pointers.
With the script pointing `core.hooksPath` at a folder holding only
`exec git lfs pre-push "$@"`, all checks passed. `scripts/b9-integration.sh` already
handles this: it sets `core.hooksPath` to the clone's own hooks folder and runs
`git lfs install --local`, so it needs no change.

## Unknown namespaces (2026-12-06)

The operator decided that `POST /admin/repos` refuses a namespace that does not exist.
Docs: the Artifacts REST API page (developers.cloudflare.com/artifacts/api/rest-api/)
lists `GET /artifacts/namespaces/:namespace` (get), `POST /artifacts/namespaces
{namespace, jurisdiction?}` (create, account-level), and `DELETE` (namespace must be
empty). The dashboard can also create namespaces (changelog 2026-06-17).

### REST probes (21:56 UTC, API token redacted)

```
GET  namespaces/test (5 times)                 200  0.07 to 0.13 s
GET  namespaces/lfsx-test-nope (5 times)       404  "Namespace not found" (code 10200), 0.11 to 0.34 s
POST namespaces {namespace: lfsx-test-ns-<t>}  201  {namespace, jurisdiction: "unrestricted", repo_count: 0, ...}
POST the same again                            409  "Namespace already exists" (code 10201)
GET  namespaces/lfsx-test-ns-<t>               200
DELETE namespaces/lfsx-test-ns-<t>             204
GET  after delete                              404
```

### Cost per check

`bash scripts/b5-usage.sh 2026-12-06T21:55:00Z`, about 3 minutes later:

```
21:56  test/_directory            action  namespace_get     5
21:56  lfsx-test-nope/_directory  error   clientError       5  namespace_get rejected
21:56  lfsx-test-ns-<t>/_directory action namespace_create  1
21:56  lfsx-test-ns-<t>/_directory action namespace_get     1
21:56  lfsx-test-ns-<t>/_directory action namespace_delete  1
21:56  _account/_directory        error   clientError       1  namespace_create rejected
21:56  lfsx-test-ns-<t>/_directory error  clientError       1  namespace_get rejected
```

Unlike hoard's `info/refs` access check (B5: no event), every namespace GET produces one
usage event, a 404 included. The pricing page (updated 2026-11-16, billing from
2026-11-19) bills "repo operations, such as `create`, `push`, `pull`, and `clone`" and
does not say whether `namespace_get` is one. So the check costs one REST call (about
0.1 s) per create and, at worst, one billed operation: $0.00015 past the 10,000
included per month. A create already costs at least `create` or `fork` plus
`token_create`. The first invoice check in TODO now covers this event too.

### Integration run

`scripts/b2-integration.sh` against `vp dev`, 66 of 66 passed, including the new step:
`POST /admin/repos` for `lfsx-test-no-such-ns` answered 404 "namespace ... does not exist"
with no template field, with `true` and with `false`. The usage data shows 3 rejected
`namespace_get` events for it and no create or fork, so nothing was created. The script's
own repos were deleted by the script.

## MCP M1: list repos (2026-12-06)

The MCP plan (`docs/roadmap/mcp.md`, M1) needs a list of a namespace's repos, for
operators now and for the agents' `list_repos` tool and daily create cap later.

Docs: the Cloudflare OpenAPI spec for `GET /accounts/:id/artifacts/namespaces/:ns/repos`
lists query parameters `limit` (1 to 200, default 50), `cursor`, `search`, `sort`
(`created_at` default, `updated_at`, `last_push_at`, `name`) and `direction` (`desc`
default). Each repo has `id`, `name`, `description`, `default_branch`, `created_at`,
`updated_at`, `last_push_at`, `source`, `read_only` and `remote`. `result_info` is either
a cursor form (`cursor`, `per_page`, `count`) or a page form (`page`, `per_page`,
`total_pages`, `count`, `total_count`); the spec does not say when each is used.

### Probe (`scripts/m1-list-probe.ts`, read only, namespace `test` with 3 repos)

```
GET test/repos                       200  3 repos, page form result_info, no cursor
GET test/repos?limit=1               200  1 repo, cursor form result_info with a cursor
GET ...&cursor=<from page 1>         200  the 2nd repo, a new cursor
GET ...&cursor=<from page 2>         200  the 3rd repo, a new cursor (page is full)
GET ...&cursor=<from page 3>         200  no repos, page form result_info, no cursor
GET test/repos?limit=200             200  3 repos
GET test/repos?limit=201             400  "Too big: expected number to be <=200" (code 10100)
GET test/repos?cursor=not-a-cursor   200  the first page, as if no cursor were sent
GET lfsx-test-m1-missing-<t>/repos   200  no repos, total_count 0
GET namespaces/lfsx-test-m1-missing-<t>  404  "Namespace not found": the list did not create it
```

Each repo also carries a `status` field (`"ready"`) that the spec does not list. Cursors
are base64url text of about 90 characters.

Conclusions used by the build:

- A next page exists only when `result_info.cursor` is present. A full last page still
  carries one, and the call after it returns an empty page without one.
- An unknown cursor silently restarts at the first page, so hoard passes on only cursors
  from Artifacts and the README says so.
- A missing namespace looks like an empty one. `GET /admin/repos` therefore checks the
  namespace (one `namespace_get`, FINDINGS "Unknown namespaces") only when the first page
  is empty, and answers 404 for a missing one.

### Live check against `vp dev` (2026-12-06)

With `ADMIN_TOKEN` from `.env`: `GET /admin/repos?namespace=test` gave 200 with the 3
repos and their hoard remotes and `next_cursor: null`; `limit=1` gave 1 repo and a
cursor; that cursor with `limit=2` gave the other 2; `namespace=lfsx-test-m1-nope` gave
404; `limit=500` gave 400; a wrong token gave 401. Nothing was created.

## MCP M3: the /mcp route (2026-12-06)

SDK: `@modelcontextprotocol/server` 2.4.0 (latest allowed by pnpm's release age on
2026-12-06; the stack had tried 2.3.1) with `zod` 4.6.7. Read from the package's own
type declarations and code (`dist/createMcpHandler-*.d.cts`, `dist/src-*.mjs`):

- `createMcpHandler(factory, { legacy, responseMode, maxRequestBodySize })`. The factory
  gets `{ era, authInfo, requestInfo }`. `maxRequestBodySize` answers `413` before
  parsing (default 4 MiB). `responseMode: "json"` applies to 2026-07-28 requests only.
- The 2025 path (`legacy: "stateless"`) has no JSON-only option. With
  `accept: application/json, text/event-stream`, which the MCP specification requires
  clients to send, it answers `200 text/event-stream` with one `event: message` and then
  closes. The 2026-07-28 path answers `application/json`.
- A 2026-07-28 request is recognised by its `params._meta` envelope, which must hold
  `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`,
  and it must carry an `Mcp-Method` header equal to the JSON-RPC method (and `Mcp-Name`
  for `tools/call`). Missing either answers `400` with code `-32602` or `-32020` and a
  message naming the missing key. A request with no envelope and no modern header is a
  2025 request, so `tools/list` and `tools/call` work there without an `initialize`.

### Live check against `vp dev` (2026-12-06)

Development values `AGENT_ADMIN_TOKEN` (random, never printed) and
`AGENT_NAMESPACES=test,lfsx-test-mcp` were added to the root `.env`. With `curl`:

```
2025 tools/list                               200  list_repos, list_tokens, gc_status
2026 tools/call list_repos {test, limit 2}    200  application/json, hoard remotes
2025 tools/call gc_status {test}              200  lfsx-test-seed and test, exists: true
2025 tools/call list_tokens {test, test}      200  7 tokens, all expired
2025 tools/call list_repos {nope}             200  isError: "namespace nope is not open to agents"
ADMIN_TOKEN on /mcp                           401
AGENT_ADMIN_TOKEN on GET /admin/repos         401
Origin header with the agent token            403
GET /mcp                                      405, Allow: POST
```

Nothing was created.

### Deploy (2026-12-06)

After the operator's go-ahead (passed on by Ringmaster): `pnpm run secrets gen
AGENT_ADMIN_TOKEN` stored a 32 byte value in Infisical `prod:/hoard` (never printed).
`secrets.mjs` has no command for a plain value, so `AGENT_NAMESPACES=test,lfsx-test-mcp`
was stored with the same two Infisical API calls `gen` makes (universal-auth login, then
`POST /v3/secrets/raw/AGENT_NAMESPACES`). `GC_MODE` was not touched (still unset, so
`report`). `pnpm run deploy` pushed both and deployed, with Docker Desktop stopped: no
image build was needed, which settles the TODO about deploying without Docker.

Smoke check against production, with tokens read into memory only:

```
PASS  GET /api/health 200
PASS  tools/list with the agent token: list_repos, list_tokens, gc_status
PASS  list_repos test: 200 with /git/test/ remotes
PASS  list_repos outside AGENT_NAMESPACES refused
PASS  ADMIN_TOKEN, GC_TOKEN and no token on /mcp: 401
PASS  Origin on /mcp: 403
PASS  agent token on GET /admin/repos: 401
PASS  ADMIN_TOKEN on GET /admin/repos and GET /admin/repos/test/test/tokens: 200
PASS  GC_TOKEN on GET /gc/repos: 200
PASS  LFS batch and Git info/refs without a token: 401 (LFS-Authenticate set)
PASS  LFS batch download with a 5 minute read token for test/test: 200, 100 MiB object read in full
PASS  that read token revoked afterwards
```

## MCP M4 deploy and M5 integration run (2026-12-06)

### M4 deploy

After the operator's go-ahead: `pnpm run deploy` from `main` at `9a9a6ca` (no secret
changes; `secrets status` showed both agent values already on the Worker, `GC_MODE`
unset). The M3 smoke check, updated for eight tools, passed 16 of 16 again, including the
authenticated LFS download with a revoked-afterwards read token.

### Integration run against production

`PROXY=https://hoard.<subdomain>.workers.dev SECRETS=infisical CREATE_NAMESPACE=1 node
--env-file=.env scripts/mcp-integration.ts`: **64 passed, 0 failed.** It created the
namespace `lfsx-test-mcp` (Artifacts answered 201) and then, for each protocol revision
(2025-11-25 and 2026-07-28):

- `tools/list` was exactly the eight tools; `list_repos` answered;
- a namespace outside `AGENT_NAMESPACES`, a 7 day + 1 s lifetime and the `template` name
  were refused;
- `create_repo` made a blank repo with a write token expiring in one day;
- git and git-lfs pushed a `.gitattributes` and a 1 MiB `.bin` with that token, and a
  fresh clone got the file back byte for byte;
- `mint_token` (read, 10 minutes), `list_tokens` (active), `revoke_token`, `list_tokens`
  (revoked);
- `fork_repo` copied the one LFS file (`objects_copied: 1`) and `copy_from_parent`
  repeated safely; `gc_status` listed the repo with `exists: true`.

Then the caps: on the first repo, mints passed with 2, 3 and 4 active tokens and the next
was refused ("already has 5 active tokens"); creates passed with 4 to 9 repos made today
and the next was refused ("already has 10 repos created in the last 24 hours"). Cleanup
deleted all 10 repos with `ADMIN_TOKEN` (200 each); afterwards `GET /admin/repos` listed 0
repos in `lfsx-test-mcp` and `GET /gc/repos` showed no R2 prefix under it.

New fact: **a new repo starts with 2 active tokens, not 1.** Artifacts' create and fork
answers carry their own 24 hour write token (FINDINGS B7), which hoard ignores but which
stays active, next to the one hoard mints. So an agent can mint 3 more tokens for a repo
it just made before the cap of 5 applies, until that 24 hour token expires. Harmless (the
cap still bounds it), and noted in the README.

### Client setup

Only Claude Code (2.1.337) is installed on this machine; Cursor, VS Code and Codex are
not. With the README's `.mcp.json` in a scratch folder (approved with
`enableAllProjectMcpServers` in its `.claude/settings.local.json`) and
`HOARD_AGENT_TOKEN` set in the environment, `claude -p` with only
`mcp__hoard__list_repos` allowed called the tool and answered `template, lfsx-test-seed`:
Claude Code expands `${HOARD_AGENT_TOKEN}` in `.mcp.json` headers and connects to the
2025 or 2026 path on its own. `claude mcp list` shows such a server as "Pending approval"
until the folder is trusted interactively. The other clients' setup stays unverified
(TODO).

### Audit lines in production

`void project logs` only streams live (Cloudflare tail; `--range` selects nothing older),
so a 150 second tail ran while the smoke check and the Claude Code call above ran. It
showed the expected lines, with fingerprints only and no token anywhere (no `art_v` in 39
lines), for example:

```
{"at":"mcp","method":"POST","status":401,"agent":"m3-smoke","auth":"Bearer #<fp>"}
{"at":"mcp","method":"POST","status":403,"agent":"m3-smoke","auth":"Bearer #<fp>"}
{"at":"mcp-tool","tool":"list_repos","namespace":"other","agent":"m3-smoke","auth":"Bearer #<fp>","result":"refused"}
{"at":"mcp-tool","tool":"list_repos","namespace":"test","agent":"claude-code","auth":"Bearer #<fp>","result":"ok"}
```

Every `/mcp` request also logged an SDK warning: `responseMode: 'json' drops mid-call
notifications`. hoard's tools send no notifications, and the default `"auto"` answers
2026-07-28 requests with plain JSON in that case, so M5 drops the option; a unit test now
checks that a 2026-07-28 answer is `application/json` and that no warning is logged.

### M5 deploy (2026-12-06)

After PR #15 merged, with the M5 go-ahead: `pnpm run deploy` from `main` at `e1af250`
(the `responseMode` change only). Smoke check 16 of 16. A 75 second live tail during a
second smoke run showed 9 `mcp` and `mcp-tool` lines and no `responseMode` warning, which
every request had logged before.

## Security review batch C (2026-12-06)

The verified security review (2026-12-06, finding C-3) asked whether the git proxy's
upstream `fetch` should stop following redirects, and to test Artifacts first.

### Does Artifacts answer with redirects?

Probed `https://<account>.artifacts.cloudflare.net` directly with curl, without following
redirects, using a fresh 10 minute read token for `test/test` (minted with
`wrangler artifacts repos issue-token`, never printed):

| Request                                               | Status                     |
| ----------------------------------------------------- | -------------------------- |
| `GET info/refs?service=git-upload-pack`, valid token  | 200                        |
| same, no token                                        | 401                        |
| same, unknown token                                   | 403                        |
| `GET info/refs` without `service`, or `service=bogus` | 403                        |
| repo that does not exist                              | 403                        |
| namespace that does not exist, no token               | 401                        |
| `GET git-upload-pack`                                 | 405                        |
| `POST git-upload-pack`, empty body                    | 500                        |
| `POST git-receive-pack`, no token                     | 401                        |
| `/git/test//test.git/info/refs` (double slash)        | 404                        |
| `info/refs/` (trailing slash)                         | 404                        |
| plain `http://` instead of `https://`                 | 401 (no redirect to https) |

No request got a 3xx. So `redirect: "manual"` on the proxy's upstream fetch changes
nothing today. It only matters if Artifacts ever starts redirecting: hoard then hands the
3xx to git instead of following it with the caller's `Authorization` header.

### Live check against `vp dev`

With all batch C changes in place, through `http://localhost:5199` and a fresh read
token: `git ls-remote` listed 2 refs, a clone of `test/test` succeeded, and
`git lfs pull -I r4-small-1794037315.bin` downloaded and smudged the file (batch and R2
GET both 200). A read token on `git-receive-pack` got 403 from Artifacts, as before. A
batch of 101 objects got 422 and a 70,000 byte batch body got 413, both without a token,
so before any Artifacts call.

The first LFS pull attempt failed with R2 `400` because the test passed the token with an
unscoped `http.extraHeader`, which git-lfs also sends to R2. That is the known trap in the
README ("Passing the token as a header instead"), not a hoard bug. A URL-scoped header
fixed it.

The `vp dev` console output did not reach the background task's output file, so the new
`service` log field was checked by unit test only (`test/git-proxy.test.ts`).

## MCP M6 deploy and M7 repo tools (2026-12-06)

### M6 deploy

After PR #16 merged, with Ringmaster's go-ahead: `pnpm run deploy` from `main` at
`6bd313c`. Smoke check 17 of 17: the earlier 14 checks with the tool list now expecting
`gc_last_report`, a new check that `gc_last_report` answers "no garbage collection report
yet" (no run has saved one), and the LFS download and token revoke pair.

### Artifacts' repo details

`GET /accounts/:id/artifacts/namespaces/test/repos/test` with the API token answered 200
with these fields: `id`, `name`, `description`, `default_branch`, `created_at`,
`updated_at`, `last_push_at`, `source`, `read_only`, `remote`. So the list fields
(`toRepoSummary`) plus `default_branch`. `repo_info` returns those and leaves out `id`,
`description` and `remote`.

### Local run of the repo route

`vp dev` with the development `.env`, routing: `/mcp` and `/mcp/<namespace>/<repo>` both
resolve (`routes/mcp.ts` beside `routes/mcp/[namespace]/[repo].ts`); `GET` on either is
`405`; `/mcp/team` is `404`; `POST` without a token is `401` on both. Then with a 5 minute
`read` token for `test/test`, minted with the REST API and revoked afterwards (`200`):

```
tools/list 200 repo_info,token_expiry,lfs_usage
repo_info 200 created 2026-11-07, last_push_at null, source null, default_branch main
token_expiry 200 your_token_expires_at matches the one active read token
lfs_usage 200 files 11, bytes 230693891, complete true
same token on /mcp/test/template 403
```

## Security review batch A (2026-12-06)

`scripts/b9-integration.sh` after the one-day grace floor, against `vp dev` (port 5199)
with the batch A code, `GRACE=20`: 44 of 44 passed, including the new check that the
Worker answers 400 to a 20 second grace with `allow_short_grace: true`. The dry run, the
sweep (2 moved) and the orphan sweep (1 moved) ran through `scripts/gc.ts --local`; the
repo `lfsx-test-b9-1796610088` and every R2 key it made were removed by the script
(covered by the "B9 test runs" row of the resources table).

## R9: garbage collection at scale, spike (2026-12-07)

The five VERIFY items of `docs/roadmap/gc-scale.md` (section 8, step 2). Read only against
production except two throwaway repos (resources table). No deploy, no Docker.

### V1: does the REST `last_push_at` change after a push? No

`scripts/r9-last-push.sh` (repo `lfsx-test-r9-1796615129`, namespace `test`):

```
create                          get: last_push_at=null updated_at=2026-12-07T03:45:29.641Z  list: null
push 1 straight to Artifacts    get: last_push_at=null updated_at unchanged                  list: null
  (checked after 5 s and 30 s)
push 2 through hoard            get: last_push_at=null updated_at unchanged                  list: null
  (checked after 5 s and 30 s)
delete repo -> 202
```

Also `GET test/repos?sort=last_push_at` (read only, 2026-12-07): `test`, `template` and
`lfsx-test-seed` all have `last_push_at: null`, although `test/test` has had many pushes
since 2026-11-07 (R3 onwards). Same as R7 saw through the binding. Neither `last_push_at`
nor `updated_at` can tell GC that a repo changed.

Replacement found, `scripts/r9-refs-fingerprint.sh` (repo `lfsx-test-r9b-1796615223`):
a SHA-256 of the protocol v0 ref advertisement (`GET info/refs?service=git-upload-pack`,
no `Git-Protocol` header) with a read token.

```
empty repo        read token: 200, 334 bytes, sha256 9723561680782760   (twice, same hash)
                  account API token: 401
after push 1      read token: 200, 384 bytes, sha256 2b583f29187ee7bd   (twice, same hash)
after push 2      read token: 200, 446 bytes, sha256 76a3087b4c11d4e2   (new branch listed)
```

The hash is stable between reads and changes on every push, including a new branch. The
account API token is refused, so each check needs a repo read token (a token operation,
billed 5 to 1). A ref advertisement alone is not an Artifacts event (B5), so the check
itself is free. The advertisement contains NUL bytes (the capability separator); code must
hash the raw bytes.

### V2: does `getSandbox` work inside a Void Workflow step? Very likely, not run live

Void 1.13.0's `dist/runtime/workflows/entry.mjs` wraps the Workflow's `run` and every
`step.do` callback in `withRuntimeEnv(env, ...)`. That is the runtime env that
`getSandbox` reads (built bundle: `let s=e(), c=s[...]`, then the binding named by
`__setSandboxBindingName("SANDBOX")`). Cron and route handlers use the same wrapper, and
the cron already starts the sandbox in production. A live check needs a deploy or Docker;
it is folded into the first Workflow PR's integration run.

### V3: what instance cap does the sandbox container get? None, by design

The built `dist/ssr/wrangler.json` has `containers[0]` = `hoard-gc-sandbox`,
`scheduling_policy: "durable_object"`, no `max_instances` and no `instance_type`. The
production application (read-only API, 2026-12-07) has the same: `configuration: {}`,
0 active instances. The scheduling policy page (modified 2026-12-03) says "The
`durable_object` policy does not support `max_instances`"; running instances count toward
the account limits, and the size is chosen at `ctx.container.start()` (default `lite`).
Void's `SandboxV1` sets `instanceType = "basic"` and passes it to `container.start`, so
`basic` is used. Consequence: the Workflow's `concurrency.limit` is the only cap on
parallel containers, so it must be set.

### V4: fresh sandbox start time. Not measurable yet

Production has never started the GC container: `.gc/last-run.json` does not exist yet
(the manual dry run of 2026-12-06 used the admin route, not the container), and the first
scheduled run is 2026-12-13 03:00 UTC. Measuring now would need a deploy, Docker, or
triggering production GC. Plan: read the per-repo timings of the 2026-12-13 run from
`void project logs`, and keep the 15 s per sandbox assumption until then.

### V5: deploy credential for Workflows and D1. Partly answered

`void cloudflare status`: deploys use Void's OAuth login for the one account, which
already deployed a Durable Object, a container application and a cron. Void's Workflows
guide says paid Workflow settings need Account Settings: Read; a concurrency limit of 10
is below the 100 that needs Workers Paid, so it may not need it. Whether the OAuth login
covers D1 and Workflows cannot be checked without a deploy (no scopes are shown, and no
local wrangler is installed). Void deploys are staged, so a missing permission fails the
deploy before traffic moves. Checked at the first Workflow deploy, with the operator.

### Design consequence

`docs/roadmap/gc-scale.md` is updated: the push signal is the ref advertisement hash,
checked by each repo's Workflow instance before it starts a container, instead of
`last_push_at` in the planner.

## GC at scale, step 5: Workflow fan-out (2026-12-12)

Built, not deployed. Checked without a deploy:

- `vp build` writes `dist/ssr/wrangler.json` with the workflow `hoard-gc-repo` (binding
  `WORKFLOW_GC_REPO`, class `GcRepoWorkflow`, `concurrency.limit` 10), the unchanged
  `hoard-gc-sandbox` container, the Sunday cron and the D1 binding.
- `createBatch({ instances })` reports an existing ID in `errors` (code 10405) and does not
  throw (Cloudflare Workflows docs, read 2026-12-12).
- A deploy without `concurrency.limit` removes the limit (concurrency limits page,
  modified 2026-11-10).

Open until the first deploy: V2 (`void/sandbox` inside a step), V5 (deploy token), and the
ref advertisement request from a Worker (R9 read it with curl). The live run below settles
them.

### Step 5 live run (2026-12-13)

Deployed, then run on the production Worker with `GC_MODE=report`. Instances were created
through the Workflows API (trigger source `api`), not by the cron, for three throwaway
repos `lfsx-test-step5-1797154526-{a,b,c}` in namespace `test`. All six instances
completed. Read back from the Workflows API:

| Run | Repo    | `check refs` result     | Instance result | Steps after `check refs`       |
| --- | ------- | ----------------------- | --------------- | ------------------------------ |
| 1   | a, b, c | `due: new`, a hash      | `marked`        | `mark and sweep`, `save state` |
| 2   | a, b    | `due: null`, as run 1   | `unchanged`     | `save report`                  |
| 2   | c       | `due: pushed`, new hash | `marked`        | `mark and sweep`, `save state` |

Proven:

- `void/sandbox` works inside a Workflow step (R9 V2): every `mark and sweep` step returned
  the mark's counts.
- The ref advertisement request and hash work from the Worker.
- An unchanged repo is skipped without a container. The state rows that made this possible
  were written by hand: in report mode the Worker stores no hash.
- A pushed repo is marked again.
- The Workflow has `concurrency.limit` 10, and deploying it worked (V5).

Not proven:

- The planner starting one instance per due repo. Its first cron run is 2026-12-20.
- The Worker storing the ref hash itself. Only a sweep-fed mark does that, so it waits for
  `GC_MODE=sweep`.

Retention: the live Workflow version has `default_retention` 2592000000 ms (30 days) for
both success and error, with nothing set in `void.config.ts`. The Workflows docs (read
2026-12-13, "Default instance retention") give 7 days for Paid Workflows created after the
2026-09-10 default change, and `hoard-gc-repo` was created on 2026-12-13. The reason for the
difference is not known. Storage cost: gc-scale.md section 5.

Checked afterwards: the three repos are not in namespace `test`, and `gc_repo_state` has no
`lfsx-test-step5` row. The per-repo report files under `.gc/runs/2026-12-13/` were not
checked.

### `/browse` real-account trial (2026-12-17)

Repo: `test/hoard-trial-express`, imported with `importRepo` (39 s, no `depth`; express is
under the 40 MB limit). The dev server ran with the real `.env` and the browser used
`http://me:<ADMIN_TOKEN>@localhost:5173/browse`. Reads counted by wrapping `fetch` around a
fresh handler per view (cold caches; warm views are cheaper). Latency is from a Windows
machine, handler included, one run each.

| View                                              | Upstream REST reads        | Time           |
| ------------------------------------------------- | -------------------------- | -------------- |
| Namespace list                                    | 1                          | 0.17 s         |
| Repo list (100)                                   | 1                          | 0.2 s          |
| Ref picker                                        | 1                          | 0.23 s         |
| Tree, repo root                                   | 3 (refs, tip commit, tree) | 0.5 s          |
| Tree, one folder deep                             | 4                          | 0.5 s          |
| Text file                                         | 2 (refs, file)             | 0.3 to 0.4 s   |
| Binary file                                       | 1                          | 0.14 s         |
| Commit log page (30)                              | 1                          | 0.14 to 0.25 s |
| Commit diff, 1 file                               | 6                          | 0.6 s          |
| Commit diff, 75 files, SDK default (300 files)    | 156                        | 4.4 s          |
| Commit diff, 75 files, `maxFiles: 25`             | 56                         | 3.1 s          |
| Commit diff, 31 files (15 binary), `maxFiles: 25` | 33                         | 1.7 s          |

- A big commit is the cost risk: about two blob reads per file. The viewer now asks for 25
  files. At 56 reads a diff, 20 such views in 5 minutes reach the account limit of about
  1,200 requests (shared with hoard's own use).
- The diff header counts (`stats`) cover only the files shown (SDK doc), so the viewer now
  says "N files shown" and names the omitted count.
- The repo's `default_branch` says `main`; `listRefs().defaultBranch` says `master` (the SDK
  doc warns about this after an import). The viewer uses the refs answer.
- Imported repos have `last_push_at: null`, so the repo list shows "no pushes yet".
- Not exercised for lack of data: tags (the import brought none) and a file over 1 MB
  (express has none; the notice is covered by `test/browse-format.test.ts` and the mock).
- A page address with a user name and password made every relative `fetch` throw
  ("Request cannot be constructed from a URL that includes credentials"). The client now
  builds the API address from `location.origin`. The browser sent the sign-in with the
  address's credentials; the native Basic sign-in dialog itself could not be driven from
  Orca's embedded browser (the page never finished loading, no JavaScript dialog). curl
  confirmed: no auth 401, wrong Bearer 401, Bearer 200, Basic 200, wrong Basic 401,
  `/admin/repos` with Basic 401, 401 carries `WWW-Authenticate: Basic realm="hoard"`.
- A stale dev server from the earlier session (fake env) survived `TaskStop` and kept the
  port; Vite's command lock named its PID. Stop the process tree, not only the task.
