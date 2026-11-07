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
