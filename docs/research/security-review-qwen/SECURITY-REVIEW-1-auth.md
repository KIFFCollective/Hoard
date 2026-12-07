# Security Review Area 1: Authentication, Tokens, and Git Proxy

**Date:** 2026-12-06
**Scope:** Admin auth, token expiry, input validation, redaction, git proxy, health endpoint.
**Files reviewed:** `server/services/admin-auth.ts`, `server/services/artifacts-access.ts`, `server/services/token-expiry.ts`, `server/names.ts`, `server/redact.ts`, `server/settings.ts`, `env.ts`, `server/services/git-proxy.ts`, `routes/git/[...path].ts`, `routes/api/health.ts`

---

## FINDING 1: Misleading `WWW-Authenticate` header on expired token response

- **Severity:** low
- **File:** `server/services/git-proxy.ts:65`
- **What an attacker needs:** Nothing. This fires on any expired token.
- **Issue:** The expired-token response (line 65) sets `WWW-Authenticate: Basic realm="hoard"`, but the admin and Git routes use `Bearer` tokens, not Basic authentication. Git clients will retry with Basic credentials, which the proxy does not accept, so the retry fails anyway. The correct header would be `WWW-Authenticate: Bearer realm="hoard"`.
- **Exploit scenario:** An attacker with an expired token sees a 401 with `Basic` challenge, retries with Basic auth, gets refused, and is no worse off than before. No security impact, but it wastes a round-trip and confuses automated tools that parse the challenge.
- **Suggested fix:** Change `www-authenticate` on line 65 from `'Basic realm="hoard"'` to `'Bearer realm="hoard"'`.

---

## FINDING 2: Token expiry regex is permissive on character set

- **Severity:** low
- **File:** `server/services/token-expiry.ts:13`
- **What an attacker needs:** To craft a token string that matches the expiry regex.
- **Issue:** The `EXPIRES_LABEL` regex on line 13 is `/\?expires=(\d{1,12})$/`. It accepts 1 to 12 digits with no upper bound on the numeric value. A token like `art_v2_x_abc?expires=999999999999` (year 34,934) matches, and `labelledExpiry` returns `999999999999`, which is in the far future, so `hasExpiredLabel` returns `false`. This is not an exploit -- the request still goes to Artifacts for the real decision. However, the regex also does not reject tokens with extra characters after the expiry value (it uses `$`, which anchors correctly), so this is only a concern if the regex is copied elsewhere.
- **Exploit scenario:** None. The label is documented as a hint only (token-expiry.ts lines 6-10), and every request still reaches Artifacts for the authoritative check.
- **Suggested fix:** No change needed for security. Consider adding an upper bound like `\d{1,10}` to cap at year 2038 and document the rationale.

---

## FINDING 3: `tokenFromAuthorization` accepts arbitrary Bearer payloads

- **Severity:** info
- **File:** `server/services/token-expiry.ts:25`
- **What an attacker needs:** To send a Bearer token that is not a valid Artifacts token.
- **Issue:** Line 25 of `token-expiry.ts` returns any non-empty string after `Bearer ` as the token, with no format validation. A completely arbitrary string (e.g., a path traversal attempt like `../../../etc/passwd`) is passed to `labelledExpiry`, which runs the expiry regex against it and returns `null` if it does not match. The function then returns `false` from `hasExpiredLabel`, so the request proceeds normally to Artifacts.
- **Exploit scenario:** No direct impact. The token is validated by Artifacts upstream, and the expiry check safely rejects it. However, if this function is reused in a different context where the token value is used unvalidated, the lack of checking could be dangerous.
- **Suggested fix:** No change needed here. Consider adding an assertion or comment that this function is only used for expiry detection and that the token is validated upstream.

---

## FINDING 4: `redactArtifactsTokens` regex is broad and may false-positive

- **Severity:** info
- **File:** `server/redact.ts:18`
- **What an attacker needs:** To include text matching the token pattern in a log message.
- **Issue:** The regex `/art_v\d+_[A-Za-z0-9_-]+(\?expires=\d+)?/g` on line 18 matches any string starting with `art_v` followed by a digit and then alphanumeric/underscore/hyphen characters. While Artifacts tokens follow this pattern, a commit message, file name, or documentation text containing `art_v2_abc` could be redacted. The regex does not require the string to start with `^` or be bounded by word boundaries.
- **Exploit scenario:** An attacker crafts a commit message or file name containing `art_v2_<random>` to have legitimate text redacted from logs. Conversely, a real token in a log would be redacted (which is the intended behavior).
- **Suggested fix:** Add word boundaries or a required prefix like `Bearer ` to reduce false positives, or accept the broad match since false redaction is less harmful than a missed redaction.

---

## FINDING 5: Query string logged in proxy trace

- **Severity:** info
- **File:** `server/services/git-proxy.ts:88,110`
- **What an attacker needs:** To craft a request URL with sensitive data in the query string.
- **Issue:** Lines 88 and 110 log `url.search` (the query string) in JSON log entries. While Git smart HTTP rarely uses query parameters, and the upstream URL (line 45) preserves the query, an attacker could theoretically embed a token or other secret in the query string, which would appear in logs.
- **Exploit scenario:** A compromised client embeds an Artifacts token or other credential in the query string of a Git request. The proxy logs the full query, and the log is accessible to someone who can read Cloudflare Worker logs.
- **Suggested fix:** Redact query parameters containing sensitive keys, or omit `query` from log entries entirely. Git smart HTTP does not use query parameters, so dropping `url.search` from the log is safe.

---

## FINDING 6: `checkAccountId` is called twice for the same value in `proxyGitRequest`

- **Severity:** info
- **File:** `server/services/git-proxy.ts:44,98`
- **What an attacker needs:** N/A (not a security issue).
- **Issue:** `checkAccountId` (line 44, inside `upstreamUrl`) and the `accountId` parameter (line 98, passed from the route handler) both originate from `env.ACCOUNT_ID`. The function validates the format (32 hex chars) at line 44 of `upstreamUrl`, but the route handler passes `env.ACCOUNT_ID` directly without pre-validation. If `env.ACCOUNT_ID` is misconfigured, `checkAccountId` throws, which is caught by the Worker's error handler and results in a 500.
- **Exploit scenario:** A misconfigured deployment returns 500 errors for all requests. Not exploitable by an attacker.
- **Suggested fix:** No change needed. The validation happens before the fetch, and a 500 is the correct response to misconfiguration.

---

## What I checked and found sound

### Admin authentication (`admin-auth.ts`)

- **Constant-time comparison is correct.** Both strings are hashed to 32-byte SHA-256 digests first (line 25), so the XOR comparison (lines 27-29) always runs over exactly 32 bytes. Timing reveals neither the content nor the length of the secret. This is a correct implementation.
- **Minimum token length is enforced.** Line 40 rejects tokens shorter than 32 characters with `misconfigured`, which the admin routes treat as 403. This prevents a short or placeholder token from opening the admin routes.
- **Bearer regex is tight.** Line 42 (`/^Bearer (.+)$/i`) requires at least one character after `Bearer `. Empty or missing tokens return `unauthenticated`.
- **Two credential domains are separate.** Admin routes only check `ADMIN_TOKEN`. Git and LFS routes only check the caller's `Authorization` header against Artifacts. They never cross-contaminate.

### Input validation (`names.ts`)

- **Namespace and repo patterns are strict.** `NAMESPACE_PATTERN` and `REPO_PATTERN` only allow `[A-Za-z0-9._-]` with no slashes, dots, or encoded characters. This prevents path traversal and host injection.
- **Account ID is hex-validated.** `checkAccountId` enforces exactly 32 lowercase hex characters (line 24), which prevents hostname injection in the Artifacts host.
- **R2 bucket name is validated.** `checkBucketName` enforces lowercase alphanumeric and hyphens only (line 32).
- **OID is SHA-256 strict.** `isValidOid` enforces exactly 64 lowercase hex characters (line 47).

### Artifacts access check (`artifacts-access.ts`)

- **Only 200 allows access.** `decideAccess` (line 34-37) is strict: only HTTP 200 returns `allowed`. All other statuses (including network errors and unexpected success codes) result in refusal. This is fail-closed.
- **Redirects are manual.** Line 51 sets `redirect: "manual"`, preventing redirect-based host confusion.
- **Error handling is safe.** Line 56 catches all fetch errors and returns `forbidden`. A network outage or Artifacts outage never grants access.
- **Authorization header is forwarded as-is.** Line 50 passes the caller's `Authorization` header to Artifacts unchanged. The proxy does not modify or strip parts of it.

### Token expiry (`token-expiry.ts`)

- **Expiry label is a hint only.** Lines 6-10 document that the `?expires=` suffix is not enforced by Artifacts. The label only chooses 401 over 403; it never allows a request. Every request without a past label still goes to Artifacts.
- **Basic auth parsing is correct.** Lines 26-34 base64-decode the credentials, split on the first colon, and return the password portion as the token. Invalid base64 or missing colon returns `null`.
- **No header, no label, future label all return false.** Line 48-56 of `hasExpiredLabel` safely defaults to `false` in all edge cases, so requests proceed normally to Artifacts for the authoritative decision.

### Redaction (`redact.ts`)

- **Secret headers are always redacted.** `SECRET_HEADERS` (line 4) includes `authorization`, `proxy-authorization`, and `cookie`. All three are redacted regardless of case (line 10 uses `toLowerCase`).
- **Artifacts token pattern catches the expires suffix.** The regex on line 18 matches both `art_v2_x_abc` and `art_v2_x_abc?expires=1234567890`.
- **Fingerprint is stable.** SHA-256 of the full authorization header value, first 8 hex characters. Two requests with the same credential produce the same fingerprint for correlation.

### Git proxy (`git-proxy.ts`)

- **Endpoint whitelist is enforced.** `GIT_ENDPOINTS` (line 11) limits the proxy to exactly three Git smart HTTP endpoints: `info/refs`, `git-upload-pack`, `git-receive-pack`. Any other path returns 404 (line 74).
- **Header whitelist is enforced.** `FORWARDED_REQUEST_HEADERS` (lines 15-22) forwards only six safe headers. `Host`, `Cookie`, `Proxy-Authorization`, and other potentially sensitive headers are dropped.
- **Response body is passed through unchanged.** Lines 123-125 create a new Response with the upstream status and headers, delete `set-cookie` (which Artifacts might set but the proxy does not need to relay), and stream the body. No rewriting occurs.
- **Path parsing prevents traversal.** The regex on line 33 (`/^\/git\/([^/]+)\/([^/]+)\.git\/(.+)$/`) ensures namespace and repo are single path segments with no slashes.

### Routes (`routes/git/[...path].ts`, `routes/api/health.ts`)

- **Only GET and POST are handled.** Git smart HTTP uses only these two methods. No other methods reach the proxy.
- **Health endpoint is safe.** `routes/api/health.ts` returns only `{ ok: true }`. No secrets, no system info, no debug data.

### Environment (`env.ts`, `server/settings.ts`)

- **All sensitive keys are declared.** `ACCOUNT_ID`, `R2_ACCESS_KEY`, `R2_SECRET_ACCESS_KEY`, `ARTIFACTS_API_TOKEN`, `ADMIN_TOKEN`, `GC_TOKEN` are all declared as required strings. Undeclared keys do not reach the Worker.
- **`GC_MODE` is constrained.** `oneOf(["report", "sweep"])` with a default of `"report"` prevents arbitrary values.
- **Settings pass secrets through without logging.** `server/settings.ts` reads from `env` and constructs objects for route handlers. No logging or serialization of secret values occurs.
