# Security Review — Area 2: Git LFS Batch API & Presigned R2 URLs

**Date:** 2026-12-06
**Reviewer:** Security review agent (Area 2 of 5)
**Scope:** `server/services/lfs.ts`, `server/services/presign.ts`, route handlers for batch/verify, `server/names.ts`, `server/services/artifacts-access.ts`, `server/services/token-expiry.ts`, `server/services/gc-policy.ts`, `server/redact.ts`

---

## Findings

### F2-1 — Batch size 1000 objects enables R2 DoS amplification

- **Severity:** Medium
- **File:** `server/services/lfs.ts:24`
- **Attacker requirements:** Read or write access to any repo (valid Artifacts token).
- **Description:** `MAX_OBJECTS_PER_BATCH` is set to 1000, ten times the git-lfs default of 100. Each object in a batch triggers at least one R2 `HEAD` request (via `statObject` in `buildBatchResponse`, line 102). An attacker with a valid token can send a single batch request with 1000 objects, generating 1000 R2 HEAD requests per call. Repeated calls can amplify load and cost against R2 (per-request charges, API rate limits). The git-lfs client defaults to 100, but a malicious or misconfigured client can specify any number up to 1000.
- **Suggested fix:** Lower `MAX_OBJECTS_PER_BATCH` to 100 (matching git-lfs defaults) or lower still (e.g. 50). Document the rationale.
- **Impact:** Denial of service against R2 (cost amplification, potential rate-limit triggers).

### F2-2 — Download errors leak object existence and size information

- **Severity:** Low
- **File:** `server/services/lfs.ts:127, 129`
- **Attacker requirements:** Read access to any repo (valid Artifacts token with read scope).
- **Description:** The download response distinguishes three cases: object missing (404 with `"Object does not exist"`), size mismatch (422 with `"Object size does not match"`), and object present (200 with presigned URL). An attacker can enumerate which OIDs exist in a repo and learn their exact sizes by observing which responses they receive. This is inherent to the LFS protocol design (git-lfs _must_ know which objects exist to know what to download), but the error messages are more specific than necessary.
- **Suggested fix:** Consider returning the same 404 response for both missing objects and size mismatches (or a generic message) to reduce information leakage. However, this may break some git-lfs clients that rely on the distinction.
- **Impact:** Information disclosure (object enumeration, size fingerprinting).

### F2-3 — Presigned PUT URL valid for 15 minutes

- **Severity:** Low
- **File:** `server/services/presign.ts:10`
- **Attacker requirements:** Network interception or log access to obtain a presigned URL.
- **Description:** `PRESIGN_SECONDS` is 900 seconds (15 minutes). A leaked presigned PUT URL allows anyone to upload arbitrary content to the target R2 key. The upload requires the correct `x-amz-checksum-sha256` header (signed into the URL), so the attacker must also know the OID. However, OIDs are SHA-256 hashes of the content — if the attacker wants to upload a specific file, they already know its OID. A 15-minute window is a long time for URL leakage via browser history, proxy logs, or `console.log` traces.
- **Suggested fix:** Consider reducing to 5 minutes (300 seconds) or implementing a short grace period with server-side re-validation before R2 accepts the upload. Alternatively, add a secondary HMAC signed into the URL that the server verifies.
- **Impact:** If a presigned PUT URL is leaked, an attacker can upload content to that key within the 15-minute window.

### F2-4 — Authorization header forwarded to Artifacts without redaction

- **Severity:** Low
- **File:** `server/services/artifacts-access.ts:49-50`
- **Attacker requirements:** Any valid token (to trigger the access check).
- **Description:** The full `Authorization` header value is forwarded to Artifacts' `info/refs` endpoint. While the connection is HTTPS (preventing network interception), if the Artifacts endpoint logs request headers (which is common in internal services), the full token value could be stored. The token includes the `?expires=<unix time>` suffix, which is harmless but adds entropy. The header is not redacted in the access check itself, though it is redacted in hoard's own `console.log` output (via `describeAuthorization` in `redact.ts`).
- **Suggested fix:** No immediate fix needed. This is an inherent property of the access check design (forwarding the token to verify it). Document the assumption that Artifacts does not log Authorization headers.
- **Impact:** Potential credential exposure if Artifacts logs Authorization headers.

### F2-5 — No rate limiting on batch endpoint

- **Severity:** Low
- **File:** `server/services/lfs.ts:192-232`
- **Attacker requirements:** Any valid token (read or write scope).
- **Description:** There is no rate limiting on the batch endpoint. An attacker with a valid token can send unlimited batch requests, each generating R2 HEAD requests and Artifacts access checks. Combined with F2-1 (large batch size), this amplifies the DoS potential.
- **Suggested fix:** Add per-token rate limiting (e.g., max N batch requests per minute per token). Consider a global rate limit as well.
- **Impact:** Amplifies F2-1; enables sustained DoS against R2 and Artifacts.

---

## Items Checked and Found Sound

1. **OID validation** (`server/names.ts:47`): Strict regex `/^[0-9a-f]{64}$/` — 64 lowercase hex characters only. No path traversal or injection possible via OID.

2. **Namespace/repo validation** (`server/names.ts:7, 11`): Both patterns reject `/` and other path-separator characters. Object keys (`namespace/repo/oid`) cannot contain traversal sequences.

3. **Upload checksum enforcement** (`server/services/presign.ts:185-186`, `server/services/lfs.ts:121`): The `x-amz-checksum-sha256` header is signed into the presigned URL. R2 verifies it on upload, ensuring the uploaded content hashes to the requested OID. No bypass possible.

4. **`authenticated: true` flag** (`server/services/lfs.ts:110, 117, 135`): Tells git-lfs not to send credentials to R2 presigned URLs. Correct — R2 enforces access via the presigned URL itself, not via bearer tokens.

5. **Expired token handling** (`server/services/token-expiry.ts:48-57`): Tokens with a past `?expires=` label get 401 (not 403), prompting git to request new credentials. The label is a HINT ONLY (never allows access). Verified correct.

6. **Lock verify always returns empty** (`server/services/lfs.ts:237-251`): Returns `{"ours": [], "theirs": []}` for write-scoped access. This is by design (SPEC 2: no locking). Not a vulnerability — it's the intended behavior.

7. **Dedup logic** (`server/services/lfs.ts:105-111`): An upload is skipped only when size matches, the object is younger than `REFRESH_AGE_MS` (13 days), and the OID matches. The age check prevents reusing stale objects that could be swept by garbage collection. Verified correct.

8. **No `verify` action returned**: Intentional. R2 enforces checksum via the presigned header, which is stronger than a size-based verify. Documented in `docs/DECISIONS.md`.

9. **Error response redaction** (`server/redact.ts`): `console.log` in `handleBatch` uses `describeAuthorization` which returns only the scheme and a SHA-256 fingerprint (first 8 hex chars). No credentials logged. Verified correct.

10. **R2 HEAD error handling** (`server/services/presign.ts:235-244`): Non-404, non-2xx responses from R2 throw an error, which propagates to `handleBatch` and returns 503. No silent failures or false negatives. Verified correct.

11. **Access check failure mode** (`server/services/artifacts-access.ts:56-58`): Network errors and unexpected responses from Artifacts return `"forbidden"` (not `"allowed"`). Fail-closed design. Verified correct.

12. **Redirect handling** (`server/services/artifacts-access.ts:51`): `redirect: "manual"` prevents following redirects, so the status code reflects the actual Artifacts response. Verified correct.

13. **Garbage collection grace period** (`server/services/gc-policy.ts:10, 15`): `GRACE_MS` is 14 days, `REFRESH_AGE_MS` is 13 days (one day margin). The batch endpoint re-uploads objects older than 13 days, resetting their `LastModified` so the sweep won't delete them. Verified correct.

14. **Checksum conversion** (`server/services/presign.ts:42-45`): `checksumForOid` converts 64-char hex OID to base64 via byte-by-byte conversion. Since OIDs are validated as hex, the byte values are always 0–255 and `btoa` works correctly. Verified correct.

15. **Object key construction** (`server/services/presign.ts:23-25`): `namespace/repo/oid` — namespace and repo are validated to exclude `/`, and OID is 64 hex chars. No path traversal possible. Verified correct.
