# Findings

Running log of research results with raw evidence. One section per milestone from
`docs/roadmap/v1.md`, newest at the bottom. Quote commands, HTTP status codes and
response bodies. Redact `Authorization` headers, tokens and `?expires=` suffixes.

## Throwaway resources

Everything created for the experiment, so it can be deleted. Prefix `lfsx-test-`.

| Resource    | Kind                                           | Created    | Removal command                                                   |
| ----------- | ---------------------------------------------- | ---------- | ----------------------------------------------------------------- |
| `test/test` | Artifacts repo (namespace `test`, repo `test`) | 2026-11-06 | TODO: record command. Name predates the `lfsx-test-` prefix rule. |

## Wrong assumptions

Assumptions from the spec that turned out to be wrong. Required by SPEC 9.

- None yet.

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

Not yet recorded: how the token was minted, the naming rules, and whether Basic auth
works.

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
