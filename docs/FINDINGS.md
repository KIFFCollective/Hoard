# Findings

Running log of research results with raw evidence. One section per milestone from
`docs/roadmap/v1.md`, newest at the bottom. Quote commands, HTTP status codes and
response bodies. Redact `Authorization` headers, tokens and `?expires=` suffixes.

## Throwaway resources

Everything created for the experiment, so it can be deleted. Prefix `lfsx-test-`.

| Resource     | Kind                                                                                                                                                 | Created    | Removal command                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------- |
| `hoard`      | Worker on `hoard.<subdomain>.workers.dev`, with secrets `ACCOUNT_ID`, `R2_LFS_BUCKET`, `R2_ACCESS_KEY`, `R2_SECRET_ACCESS_KEY`; R3 and R4 spike code | 2026-11-06 | `npx void project delete` (check the docs first). Not prefixed `lfsx-test-`, because it is the project Worker. |
| `test/test`  | Artifacts repo (namespace `test`, repo `test`), holds R3 and R4 test commits                                                                         | 2026-11-06 | TODO: record command. Name predates the `lfsx-test-` prefix rule.                                              |
| `lfsx-test`  | R2 bucket (created by the maintainer), holds R4 objects under `test/test/<oid>`, about 210 MB                                                        | 2026-11-06 | Empty it, then `npx wrangler r2 bucket delete lfsx-test` (check first).                                        |
| R2 API token | S3 key pair with access to `lfsx-test` only (403 on other buckets), in `.env` and as Worker secrets                                                  | 2026-11-06 | Revoke in the dashboard (R2, Manage API tokens), then remove the Worker secrets.                               |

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

Not yet recorded: the naming rules.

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
- `Temporal` is missing on the deployed Worker as well as locally. The Workers
  compatibility flag docs do not mention it, so it is not available yet.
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
