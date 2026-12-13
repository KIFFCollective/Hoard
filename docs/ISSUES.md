# Upstream issues

Drafts of issues to report to the projects hoard depends on. Each draft says where it
goes and whether it has been filed. When an issue is filed, add its link here and in
`docs/REFERENCES.md`.

None filed. Candidates to watch:

- Cloudflare Artifacts: the docs found so far do not state that LFS is unsupported. R1
  observed a bare 404 on `info/lfs/objects/batch`. A docs note, or an LFS-shaped error
  body, would save users a confusing pre-push failure.
- Void 1.6.2: a first deploy of a project with no `cloudflare` block in `void.config.ts`
  left the workers.dev URL off, so every request got Cloudflare error 1042, and the
  deploy still reported success. The docs do not say what `workers_dev` defaults to.
  Seen 2026-11-06; not yet filed.
- Void 1.6.2: `void.lock.json` records `compatibility_date` 2026-02-24 (Void's built-in
  default in `toNativeCloudflareConfig`), while the build uses 2026-11-01 from
  `worker.compatibility_date` in `void.config.ts`. Probably cosmetic, but confusing.
  Seen 2026-11-06; not yet filed.
- Cloudflare Artifacts: no documented way to validate a repo token. Draft below.
- Void 1.6.2: an Artifacts binding (`cloudflare.artifacts` in `void.config.ts`) works in
  `vp dev` but cannot be deployed to a Worker that has secrets. Deploy stops with
  `Cloudflare binding ARTIFACTS cannot be uploaded with pinned secrets.`, because the
  pinned-secrets uploader (`bindingsFromOutput` in `dist/deploy-*.mjs`) has no case for
  the `artifacts` type. Wrangler supports it. Seen 2026-11-07 (FINDINGS R7); not yet
  filed. hoard would move B7 to the binding once this is fixed. Still missing at Void
  1.12.2 and 1.13.0 (code read 2026-12-03).
- Void 1.14.0: in a Void app, the built Worker does not read `CRON_SECRET` for
  `POST /__void/scheduled`. `docs/guide/jobs.md` says to set it and send it in
  `x-void-internal` for a manual trigger on a direct Cloudflare deployment; that sentence
  speaks of a "framework job", and only the framework deploy wrapper
  (`dist/wrapper-*.mjs`) reads it. The route a Void app gets
  (`__voidTriggerUnauthorized`, generated in `dist/index.mjs`) accepts only
  `__VOID_PROXY_TOKEN`, or the build key when that is unset. Checked 2026-12-13 in the
  installed package and in hoard's `vp build` output, where `CRON_SECRET` does not appear.
  Not tried against a deployed Worker. Not filed.
- Cloudflare Artifacts: an incompressible file just under 32 MiB (random data, 1 KiB
  under) is rejected with `zlib member compressed data exceeds maximum`, which names no
  file and no limit. Files over 32 MiB get a clear `artifacts_git_receive_pack_object_too_large`
  message with the size, the limit and a command to find the file. The near-limit case
  should get the same treatment. Seen 2026-11-07 (FINDINGS R2); not yet filed.

## Draft: document Git status codes for Artifacts tokens, or add a token check

- **Goes to:** Cloudflare Artifacts (beta feedback form, or the Cloudflare Community
  Artifacts category)
- **Status:** not filed
- **Seen:** 2026-11-07, Artifacts open beta

**Title:** Artifacts: document how Git routes answer for each token state, or add a
way to validate a repo token

**Body:**

We run a Worker in front of an Artifacts repo that serves Git LFS from R2 on the same
hostname. The Worker must decide whether a caller may read or write LFS objects for a
repo, and the natural credential is the caller's Artifacts repo token.

There is no documented way to check a token. The Workers binding has `createToken`,
`listTokens` (metadata only) and `revokeToken(tokenOrId)`; the REST API has the same.

What works today is a Git request: `GET <remote>/info/refs?service=git-upload-pack`
for read access and `?service=git-receive-pack` for write access. We observed:

| Token                        | upload-pack | receive-pack |
| ---------------------------- | ----------- | ------------ |
| none or unknown              | 401         | 401          |
| valid write token            | 200         | 200          |
| valid read token             | 200         | 403          |
| write token for another repo | 403         | 403          |
| expired token                | 403         | 403          |

These codes are not documented, so we cannot rely on them staying the same. In
particular, if the write check moved from `info/refs` to the `git-receive-pack` POST,
a read token would pass our write check.

Requests, any one of which would solve it:

1. Document the status codes above as stable behavior, including that write scope is
   enforced at `info/refs?service=git-receive-pack`.
2. Add a check to the binding, for example
   `repo.verifyToken(token): Promise<{ valid, scope, expiresAt } | null>`.
   `revokeToken` already accepts a plaintext token, so the lookup exists.
3. Return 401 instead of 403 for expired tokens, so Git asks the credential helper for a
   new one instead of failing.

Environment: git 2.53.0, git-lfs 3.7.1, Artifacts open beta, tokens minted with
`wrangler artifacts repos issue-token` (wrangler 4.158.0).
