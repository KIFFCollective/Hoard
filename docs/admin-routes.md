# Admin routes (operators)

Moved out of the [README](../README.md#admin-routes-operators). Deploy hoard first (README, "Deploy hoard").

Operators manage repos through hoard's `/admin/` routes. Every call needs
`Authorization: Bearer <ADMIN_TOKEN>`. User tokens never work here, and `ADMIN_TOKEN`
never works on the Git and LFS routes. The examples use these shell variables:

```
HOARD=https://hoard.kiff.website
ADMIN="Authorization: Bearer <ADMIN_TOKEN>"
```

Namespace names are 2 to 63 characters. Namespace and repo names start with a letter or
digit and may contain letters, digits, `.`, `_` and `-`. hoard limits repo names to 100
characters. The name `template` is reserved (see below).

## Create a namespace

hoard creates repos only in a namespace that already exists. `POST /admin/repos` for any
other namespace answers `404` and creates nothing, so a typo cannot make a new namespace.
Create a namespace once with the Artifacts REST API, using the same Cloudflare API token
as `ARTIFACTS_API_TOKEN` (Artifacts Edit):

```
curl -X POST -H "Authorization: Bearer <ARTIFACTS_API_TOKEN>"   -H "Content-Type: application/json" -d '{"namespace":"<namespace>"}'   "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/artifacts/namespaces"
```

The answer is `201`, or `409` if the namespace exists already. The Cloudflare dashboard
can create namespaces too (Artifacts, Namespaces). Add
`"jurisdiction":"eu"` or `"us"` to keep its repos in that region; this cannot be changed
later. `scripts/create-repo.sh` also creates the namespace when it does not exist yet,
because Artifacts creates one on demand for a direct `POST /repos`. An empty namespace
can be deleted with `DELETE` on `.../artifacts/namespaces/<namespace>`.

## Optional, once per namespace: create the template repo

When a namespace has a repo called `template`, new repos are forks of it and start with
its seeded `.gitattributes`. Without one, new repos start blank. Create it once per
namespace with the script (it needs `ACCOUNT_ID` and `ARTIFACTS_API_TOKEN` in `.env`):

```
TOKEN_FILE=~/private/template.token NAMESPACE=<namespace> TTL=3600 \
bash scripts/create-repo.sh template
```

The token it writes is only needed if you want to change the template later (for
example to edit its `.gitattributes`); delete the file otherwise. Changes to the
template only affect repos created afterwards. The admin routes refuse to create or
delete a repo called `template`. Delete it with the REST API or the dashboard if you
must.

## Create a repo

```
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"namespace":"<namespace>","name":"cheese","ttl":2592000}' "$HOARD/admin/repos"
```

The answer (`201`) holds the hoard remote URL, a write token, and `created_from`, which
says how the repo was made: `"template"` or `"blank"`. The token is shown
only in this answer, never again, and hoard never logs it. Give the user the URL and
the token over a safe channel. The token is their credential for both Git and LFS.

```
{ "namespace": "<namespace>", "name": "cheese",
  "remote": "https://hoard.kiff.website/git/<namespace>/cheese.git",
  "created_from": "template",
  "token": "art_v2_...?expires=...", "token_id": "...", "scope": "write",
  "expires_at": "..." }
```

`ttl` is the token lifetime in seconds. It is optional. The default is 2,592,000
(30 days), the minimum is 60 and the maximum is 31,536,000 (one year). An existing name
gets `409`.

A namespace that does not exist gets `404` with a hint, whatever `template` says, and
nothing is created (see "Create a namespace" above).

`template` is optional and chooses how the repo starts:

- left out: a fork of the namespace's `template` repo if it exists, otherwise blank;
- `true`: a fork of the template. If the namespace has no template, the answer is `404`
  with a hint, and nothing is created;
- `false`: blank, even when a template exists.

A blank repo is empty: no commits and no `.gitattributes`. Until the user adds one,
git-lfs tracks nothing, so large files go into Git itself instead of R2. Tell the user
to copy `seed/gitattributes` into the repo as `.gitattributes` and commit it before
adding any large file (see "The seeded patterns").

## List repos

```
# The newest 100 repos of a namespace (limit 1 to 200, default 100):
curl -H "$ADMIN" "$HOARD/admin/repos?namespace=<namespace>&limit=100"

# The next page, while next_cursor is not null:
curl -H "$ADMIN" "$HOARD/admin/repos?namespace=<namespace>&cursor=<next_cursor>"
```

The answer lists each repo's `name`, hoard `remote`, `parent` (the repo it was forked
from, `template` for a repo made from the template, or `null`), `created_at`,
`updated_at`, `last_push_at` and `read_only`, newest first, plus `next_cursor`. Pass only
a `next_cursor` from a previous answer: Artifacts ignores a cursor it does not know and
starts again at the first page. A namespace that does not exist gets `404`; an empty one
gets an empty list.

## Mint, list and revoke tokens

```
# Another token, for rotation or a read-only user (scope "read" or "write"):
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"scope":"read","ttl":2592000}' "$HOARD/admin/repos/<namespace>/cheese/tokens"

# The repo's tokens (id, scope, state, dates; never the token itself):
curl -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese/tokens"

# Revoke one by id:
curl -X DELETE -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese/tokens/<token id>"
```

Revocation takes effect at once. hoard first checks that the id belongs to that repo,
because Artifacts revokes ids across the whole namespace. A revoked token gets `403`,
not `401`, so the user's git does not ask for a new token by itself. They have to
remove the old one from their credential helper (see "When your token expires" in the [README](../README.md#when-your-token-expires)).

## Fork a repo

```
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"name":"brie","ttl":2592000}' "$HOARD/admin/repos/<namespace>/cheese/fork"
```

This forks `cheese` into a new repo `brie` in the same namespace, copies every LFS file
of `cheese` to `brie`, and mints a write token for `brie`. The answer (`201`) looks like
the one for creating a repo, plus `parent` and the copy counts. The fork keeps its own
copies, so it keeps working if `cheese` is later deleted. Each shared LFS file is then
stored, and paid for, twice. `ttl` works as above. An existing name gets `409`.

One call copies at most 1,000 LFS files. If `more_objects_remaining` is `true`, continue
with `copy-from-parent` (below) and pass the `next_start_after` value from the answer.

## Copy LFS files into a fork made elsewhere

A fork made in the Cloudflare dashboard or with the Artifacts API has no LFS files in
hoard, so its LFS downloads fail. Copy its parent's files into it:

```
curl -X POST -H "$ADMIN" "$HOARD/admin/repos/<namespace>/brie/copy-from-parent"

# Continue a copy that stopped at the 1,000 file limit:
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"start_after":"<next_start_after from the last answer>"}' \
  "$HOARD/admin/repos/<namespace>/brie/copy-from-parent"
```

hoard reads the parent from Artifacts and names it in the answer as `parent`. Check that
it is the repo you expect: if the original parent was deleted and a new repo now has its
name, hoard copies from the new repo. A repo that is not a fork (a blank repo, for
example), or that was created from the template, gets `409`. Running the copy again is safe. It copies the files again
(one R2 write operation each) but changes nothing.

## Delete a repo

```
curl -X DELETE -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese"
```

This deletes the Artifacts repo, then moves every LFS file under the repo's R2 prefix to
`.trash/<namespace>/<repo>/` in the same bucket. An R2 lifecycle rule removes trash after
30 days (see "Garbage collection" in the [README](../README.md#garbage-collection)), so until then an accidental delete can be undone on
the LFS side (the Git history is gone for good). The answer counts the moved objects
(`objects_trashed`). One call moves at most 2,000 objects; if `more_objects_remaining` is
`true`, run the same command again. Repeating it is always safe. Git access ends a few
seconds after the call. If anyone might still have been pushing, run it once more a
minute later to move any LFS files uploaded in those seconds (the weekly garbage
collection also finds them).

## Without the admin routes

`scripts/create-repo.sh` still creates a repo directly (it needs `ACCOUNT_ID` and
`ARTIFACTS_API_TOKEN` in `.env`):

```
TOKEN_FILE=~/private/cheese.token \
PROXY=https://hoard.kiff.website \
NAMESPACE=<namespace> \
bash scripts/create-repo.sh cheese
```

- `TOKEN_FILE` is where the new token is written. It is never printed, and the script
  refuses to overwrite an existing file. On Windows the file is readable by other local
  users, so keep it in a private folder.
- `TTL` sets the token lifetime in seconds (default 30 days, maximum one year).
- `NAMESPACE` defaults to `ARTIFACTS_NAMESPACE` from `.env`.

## The seeded patterns

`seed/gitattributes` sends these file types to LFS: `.zip`, `.7z`, `.gz`, `.tar`,
`.iso`, `.bin`, `.exe`, `.dll`, `.psd`, `.blend`, `.fbx`, `.wav`, `.mp4` and `.mov`.
Edit the file before creating repos to change the default. In an existing repo, edit
its `.gitattributes` and commit the change.

A pattern must be in `.gitattributes` before a file of that type is committed. A file
committed earlier stays a normal Git file and counts against the Artifacts limits
below. `git lfs migrate import --include="*.ext"` can convert such files, but it
rewrites history.
