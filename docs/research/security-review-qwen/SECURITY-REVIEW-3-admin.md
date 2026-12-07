# Security Review — Area 3: Admin Routes, Repo Creation, Tokens and Forks

## F-3.1: Parent repo name reuse during copy-from-parent

- **Severity**: medium
- **File**: `server/services/admin.ts:572-573`
- **What an attacker needs**: ADMIN_TOKEN (operator access).
- **Description**: `handleCopyFromParent` reads the fork's `source` field from the Artifacts API to determine which parent repo to copy objects from. `parseParentSource` (line 399) validates the parent name format via `isValidRepoName`, which prevents path traversal, but does not verify the parent repo still exists or is the _intended_ parent. If the original parent repo is deleted and a new repo with the same name is created, `copy-from-parent` will copy objects from the new repo instead. The response includes the parent name (line 587) but the copy proceeds silently.
- **Exploit scenario**: Operator A creates repo `foo`, forks it to `bar`. Operator A deletes `foo`. A new repo named `foo` is created (by anyone with admin access). Operator A runs `POST /admin/repos/namespace/bar/copy-from-parent`, expecting to copy objects from the original `foo`, but instead copies objects from the new `foo` — which may contain different or malicious LFS content.
- **Suggested fix**: Store the parent repo's creation timestamp or a stable ID alongside the fork's metadata, and reject copy-from-parent if the parent repo's current identity does not match the recorded one. Alternatively, require the operator to specify the parent name explicitly in the request body rather than inferring it from the fork's `source`.

## F-3.2: Orphaned repo on partial fork/create failure

- **Severity**: low
- **File**: `server/services/admin.ts:494-545` (fork), `server/services/admin.ts:189-234` (create)
- **What an attacker needs**: ADMIN_TOKEN.
- **Description**: Both `handleForkRepo` and `handleCreateRepo` create the repo in Artifacts before copying LFS objects and minting a token. If an intermediate step fails (Artifacts fork succeeds but R2 copy fails, or Artifacts fork succeeds but token mint fails), the forked repo is left in Artifacts without LFS objects and without a token. The operator receives a 502 with instructions to retry, but the orphaned repo persists. This is an acknowledged tradeoff ("no automatic retry or rollback") but the operator is not told to delete the orphan.
- **Exploit scenario**: An attacker with ADMIN_TOKEN creates a large repo, then forks it repeatedly. Each fork succeeds in Artifacts but fails during the R2 copy (triggered by a transient error or resource exhaustion). The attacker leaves behind dozens of orphaned repos in Artifacts that consume resources and clutter the namespace.
- **Suggested fix**: Add a cleanup step that deletes the Artifacts repo if the subsequent copy or mint fails. Or, instruct the operator in the error message to manually delete the orphaned repo.

## F-3.3: No rate limiting on token minting

- **Severity**: low
- **File**: `server/services/admin.ts:239-263`; route `routes/admin/repos/[namespace]/[name]/tokens/index.ts:16-23`
- **What an attacker needs**: ADMIN_TOKEN.
- **Description**: `handleMintToken` accepts a `ttl` parameter bounded by `MIN_TOKEN_TTL` (60s) and `MAX_TOKEN_TTL` (1 year), and a `scope` limited to "read" or "write". There is no rate limiting on how many tokens can be minted. An attacker who obtains the ADMIN_TOKEN can rapidly mint tokens for any repo in any namespace, each valid for up to one year.
- **Exploit scenario**: Attacker obtains ADMIN_TOKEN (e.g., via log leak). Attacker iterates over known repo names and mints a write token for each, gaining persistent write access to all repos even after the ADMIN_TOKEN is rotated.
- **Suggested fix**: Add per-IP or per-admin-token rate limiting (e.g., 10 mint requests per minute). Consider requiring a secondary confirmation for minting operations.

---

## What I checked and found sound

1. **Admin authentication** (`server/services/admin-auth.ts`): Uses SHA-256 constant-time comparison to prevent timing attacks. `MIN_ADMIN_TOKEN_LENGTH` is 32 characters, rejecting short/placeholder values. Returns "misconfigured" instead of "unauthenticated" when the token is too short, preventing enumeration.

2. **Input validation on all routes**: Every handler validates namespace and repo name via `isValidNamespace` and `isValidRepoName` (regex: `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`), preventing path traversal and injection into Artifacts API paths and R2 keys.

3. **Template repo protection**: `checkRepoNames` explicitly blocks creation or deletion of a repo named "template" (line 135-137). `handleCopyFromParent` also rejects copying from a template parent (line 579-584).

4. **Parent source validation**: `parseParentSource` (line 399-405) validates the parent name via `isValidRepoName` and confirms the namespace matches. The regex `^artifacts:([^/]+)\/([^/]+)$` prevents namespace injection.

5. **Token scope and TTL**: `parseScope` (line 150-152) only allows "read" or "write". `parseTtl` (line 143-148) enforces `MIN_TOKEN_TTL` (60s) to `MAX_TOKEN_TTL` (31,536,000s = 1 year).

6. **Token revocation safety**: `handleRevokeToken` (line 286-305) first lists all tokens for the repo and verifies the token ID belongs to it before revoking, preventing accidental revocation of another repo's token.

7. **Error responses**: `artifactsErrorResponse` (line 83-91) passes through Artifacts messages only for 400, 404, and 409. Internal/hard errors (401, 403 from Artifacts) get generic 502 messages. R2/network errors get a generic "storage request failed" message with no credentials.

8. **R2 object operations**: `copyRepoObjects` (line 432-485) validates each OID with `isValidOid` (64 lowercase hex chars) before using it as an R2 key. `trashRepoObjects` (line 354-384) has the same validation. Both have per-call caps (1000 for copy, 2000 for delete).

9. **OID validation for `start_after`**: `parseStartAfter` (line 409-412) validates the cursor as a valid OID, preventing injection into R2 listing parameters.

10. **LFS object key structure**: `repoPrefix` (line 75-77) appends a trailing slash, ensuring `namespace/repo/` never matches `namespace/repo.old/`.

11. **Route handlers**: All route files (`routes/admin/repos/index.ts`, `[namespace]/[name]/index.ts`, `fork.ts`, `copy-from-parent.ts`, `tokens/index.ts`, `tokens/[id].ts`) delegate to service handlers with parameters from URL path segments. The `void` framework routes by HTTP method, so each handler only executes for its intended method.

12. **Token never logged**: The codebase documents that minted tokens appear only in the response body of the minting call and are never logged (admin.ts line 8-9). Error handlers do not echo token values.
