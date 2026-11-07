# References

Sources behind `docs/SPEC.md`, grouped by topic. "Read" dates are when the source was
checked. Recheck anything older than a release cycle before relying on it (TECH_STACK
principle 7).

## Cloudflare Artifacts

Not yet read directly in this project. Facts in SPEC 5.2 came from earlier notes and
must be verified. Record each page here with its URL and read date when it is checked.

- Limits (per file, per push, per repo, per account, request rate)
- Pricing (billing start date, storage and operation prices)
- Workers binding (`createToken`, fork, import)
- REST API
- Events to Queues (`pushed`, `cloned`, `fetched`)
- Repo and namespace naming rules (needed for R0 and SPEC 6)

## Cloudflare R2 and Workers

- R2 presigned URLs: https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- R2 limits (single PUT, multipart): https://developers.cloudflare.com/r2/platform/limits/
- Workers limits (request body size): https://developers.cloudflare.com/workers/platform/limits/ (read 2026-11-06: 100 MB Free and Pro, 200 MB Business, by domain plan)

## Void

Version-matched docs ship in the package at `node_modules/void/docs/` once installed.
Pages to read before R3: routing (catch-all routes, raw `Response`), storage, and
deployment. Online: https://void.cloud/guide/

## Git LFS

- Spec and API docs: https://github.com/git-lfs/git-lfs/tree/main/docs
  - Batch API: `docs/api/batch.md`
  - Basic transfers: `docs/api/basic-transfers.md`
  - Server discovery: `docs/api/server-discovery.md`
  - Pointer format: `docs/spec.md`
- Git smart HTTP protocol: https://git-scm.com/docs/http-protocol

## Prior art

Found by search. Code not reviewed and licenses not checked. Treat as untrusted (SPEC 7).

- mahardi.me/lfs-proxy on tangled.org: TypeScript, Workers, R2, presigned URLs, per-repo
  key prefix.
- quaint-studios/reia-lfs-cloudflare-worker: Worker plus R2, JWT for uploads.
- shuck-dev/volley wiki ("Ci Lfs Proxy"): deployed Worker plus R2, documents the GC
  hazard and an R2 lifecycle workaround.
- Datopian Giftless: Python, runs on Cloudflare Containers with R2, has a
  multipart-basic mode that needs a special client.
- rutgerbrf/gitolfs3: S3 backed, no per-repo namespacing, no GC.
- Estranged.Lfs: C#, pluggable blob and auth interfaces.
