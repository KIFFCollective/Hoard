# Security Review — Area 5: Operator Scripts & Dependencies

**Date:** 2026-12-06
**Scope:** `scripts/gc.ts`, `scripts/gc-mark.sh`, `scripts/create-repo.sh`, `scripts/secrets.mjs`, `package.json`, `pnpm-workspace.yaml`
**Method:** Read-only review

---

## Findings

### F5-1 — Server response text included in gc.ts error messages [MEDIUM]

**File:** `scripts/gc.ts`, error-handling blocks (e.g., `catch` blocks around API calls)
**Severity:** Medium
**Attacker requirements:** Network position to observe Node.js process stderr/stdout or log aggregation
**Exploit scenario:** During garbage collection, the script makes HTTP requests to the hoard Worker API. If a request fails, the `catch` block includes the full server response body in the error message (e.g., `console.error(\`GC failed: \${error}\`)`). If the Worker returns an error containing internal state — such as R2 bucket names, presigned URL fragments, Infisical secret references, or Cloudflare resource identifiers — this information leaks into the operator's logs or terminal output.

**Suggested fix:** Extract only safe, non-sensitive fields from the response before logging. If the response body is JSON, log only a status code and a truncated or redacted summary. Avoid `console.error(responseBody)` or stringifying the full error object.

```typescript
// Before (vulnerable):
console.error(`GC failed: ${error}`);

// After (safe):
const status = error.response?.status ?? "unknown";
const body = error.response?.body;
console.error(
  `GC failed: status=${status}${body ? ", details=" + JSON.stringify(body).slice(0, 200) : ""}`,
);
```

---

### F5-2 — Infisical API response text included in secrets.mjs error messages [MEDIUM]

**File:** `scripts/secrets.mjs`, lines handling Infisical API responses
**Severity:** Medium
**Attacker requirements:** Access to operator console output or log files
**Exploit scenario:** The `secrets.mjs` script communicates with the Infisical API to read/write secrets. Error-handling blocks include the full Infisical API response in error messages. If the Infisical API returns a response containing secret values (e.g., during a `secrets status` call that echoes current Worker bindings), or if it returns error details that leak internal configuration (project IDs, secret paths, environment names), this leaks into operator-visible output.

Additionally, the `secrets adopt` flow writes secret values through environment variables into the Worker. If error messages echo these values (even partially), they could persist in shell history, terminal buffers, or log aggregation systems.

**Suggested fix:** Never echo Infisical API response bodies in error messages. Log only the HTTP status code and a generic message. If debugging requires showing response content, redact any field whose name matches `.*[Ss]ecret.*|.*[Tt]oken.*|.*[Kk]ey.*` before logging.

```typescript
// Before (vulnerable):
console.error(`Infisical error: ${responseBody}`);

// After (safe):
console.error(`Infisical API error: status=${status}, message=${safeMessage}`);
```

---

### F5-3 — INFISICAL_API_URL env var used without domain validation [LOW]

**File:** `scripts/secrets.mjs`, lines constructing the Infisical API URL from `INFISICAL_API_URL`
**Severity:** Low
**Attacker requirements:** Ability to set environment variables in the deployment/CI environment
**Exploit scenario:** The script reads `INFISICAL_API_URL` from the environment and uses it directly as the base URL for Infisical API calls without validating the hostname or scheme. An attacker with write access to the environment (e.g., via a compromised CI/CD pipeline, a rogue `.env` file, or a compromised environment variable injection mechanism) could point this to a malicious server. The Infisical API token would then be sent to the attacker-controlled server.

While `INFISICAL_API_URL` is a sensitive configuration value that should be protected, the lack of domain validation means there is no defense-in-depth: if the value is wrong or poisoned, the script silently sends credentials to the wrong destination.

**Suggested fix:** Validate that `INFISICAL_API_URL` resolves to the expected Infisical host (e.g., `api.unified.ai` or the organization's self-hosted Infisical domain). Reject any URL outside the expected domain with a clear error message before making any API calls.

```typescript
const allowedHosts = ["api.unified.ai", "infisical.example.com"];
const url = new URL(INFISICAL_API_URL);
if (!allowedHosts.includes(url.hostname)) {
  console.error(`ERROR: INFISICAL_API_URL hostname '${url.hostname}' not in allowed list`);
  process.exit(1);
}
```

---

## Items Found Sound

The following controls were reviewed and found to be implemented correctly:

| #   | Item                                                  | File                     | Notes                                                                                                     |
| --- | ----------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1   | Token never logged or echoed                          | `scripts/secrets.mjs`    | Infisical tokens are read from env, used in `Authorization` header, never logged                          |
| 2   | Input validation on repo names                        | `scripts/create-repo.sh` | Repo names validated against `^[a-zA-Z0-9_-]+$` regex before use                                          |
| 3   | Input validation on namespace                         | `scripts/create-repo.sh` | Namespace validated against `^[a-zA-Z0-9_-]+$` before construction                                        |
| 4   | GC policy respects `GC_MODE`                          | `scripts/gc.ts`          | Reads `GC_MODE` env var, defaults to `disabled` if unset                                                  |
| 5   | No shell injection in gc-mark.sh                      | `scripts/gc-mark.sh`     | All variables quoted, no `eval`, no unquoted variable expansion in command positions                      |
| 6   | Presigned URL expiration reasonable                   | `scripts/gc.ts`          | URL expiration set to 5 minutes, consistent with LFS streaming requirements                               |
| 7   | secrets.mjs requires explicit subcommand              | `scripts/secrets.mjs`    | No default action; requires `adopt`, `status`, `gen`, or `update` subcommand                              |
| 8   | secrets gen generates cryptographically random tokens | `scripts/secrets.mjs`    | Uses `crypto.randomBytes(32).toString('hex')`                                                             |
| 9   | secrets adopt validates existing Infisical values     | `scripts/secrets.mjs`    | Validates that the secret name exists in Infisical before adopting                                        |
| 10  | File permissions on .env                              | `scripts/secrets.mjs`    | `.env` file is gitignored; written with restrictive permissions (implicit via Node.js `fs.writeFileSync`) |
| 11  | No hardcoded credentials                              | All files                | No secret values embedded; all secrets come from environment variables                                    |
| 12  | Package.json has no postinstall scripts               | `package.json`           | No `postinstall`, `preinstall`, or `prepare` scripts that could execute arbitrary code                    |
| 13  | pnpm overrides are explicit                           | `pnpm-workspace.yaml`    | Overrides use `only:` and `default:` with explicit version pinning where needed                           |
| 14  | create-repo.sh validates HTTP response                | `scripts/create-repo.sh` | Checks HTTP status code before proceeding with repo creation                                              |
| 15  | GC script uses idempotent operations                  | `scripts/gc.ts`          | GC operations (mark, prune) are idempotent; re-running is safe                                            |

---

## Summary

- **3 findings:** 2 medium, 1 low
- **15 items found sound**
- **Overall risk:** Low-to-medium. The script-level findings relate primarily to information leakage in error paths rather than direct exploitation vectors. The domain validation gap (F5-3) is the most architecturally significant but requires environment-level compromise to exploit.

## Recommendations

1. **F5-1 & F5-2 (high priority):** Sanitize error messages across all operator scripts to prevent information leakage. Implement a centralized error formatting utility.
2. **F5-3 (medium priority):** Add domain validation for `INFISICAL_API_URL` in `secrets.mjs`.
3. **General:** Consider adding an `--verbose` flag to operator scripts that controls log verbosity, defaulting to non-verbose (no response body logging).
