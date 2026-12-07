# Security Review — Area 4c of 5: GC Sandbox Container and Deploy Config

**Date:** 2026-12-06
**Files reviewed:** `sandbox/Dockerfile`, `void.config.ts`, `server/services/gc-run.ts` (command-building sections), `crons/gc.ts`, `scripts/gc-mark.sh`
**Context:** Quick skim of `docs/SPEC.md` section headings (sections 1-9).

---

## Finding 1: Container has full internet access

| Field                      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Severity**               | medium                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **File**                   | `crons/gc.ts:30`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **What an attacker needs** | Compromise or exploit of the `gc-mark.sh` script, git, or git-lfs inside the container to reach the internet.                                                                                                                                                                                                                                                                                                                                             |
| **Exploit scenario**       | The sandbox runs with `enableInternet: true` so it can reach `artifacts.cloudflare.net` for the Git clone. If `gc-mark.sh` were vulnerable to command injection (e.g. if a repo name bypassed validation), the attacker would gain outbound internet access from the container. The container could then exfiltrate the `GC_READ_TOKEN` to an external server, or reach out to a command-and-control endpoint.                                            |
| **Suggested fix**          | The code comments already acknowledge this limitation (line 26-27 in `crons/gc.ts`): "Void's sandbox API cannot limit it to that host." This is a platform limitation. Mitigation: ensure the namespace/repo name validation (SPEC 6, `server/names.ts`) is robust so no untrusted input reaches the script. The current validation (letter/digit start, `[a-zA-Z0-9._-]` only, namespace 2-63 chars, repo ≤100 chars) is adequate for this threat model. |

**Analysis:** The sandbox needs internet to clone from the Artifacts Git endpoint. The `GC_READ_TOKEN` is a 10-minute read-only token for one repo, passed through the environment (not the command line), so even if the container reaches the internet, the attacker gets only one repo's read token. The real risk is if the token is exfiltrated and the attacker uses it to clone the repo and read pointer files. This is a low-impact data leak (pointer files only, no LFS object bytes). The TODO file (`docs/TODO.md` line 34) notes that optionally pinning the base image by digest is still open.

---

## Finding 2: Base image `node:26.12.1-trixie-slim` not pinned by digest

| Field                      | Value                                                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Severity**               | low                                                                                                                                                                                                                                        |
| **File**                   | `sandbox/Dockerfile:9`                                                                                                                                                                                                                     |
| **What an attacker needs** | Compromise of Docker Hub (or the node image maintainer's credentials) to push a malicious image under the same tag.                                                                                                                        |
| **Exploit scenario**       | An attacker replaces the `node:26.12.1-trixie-slim` image with a malicious variant. Subsequent builds of the GC sandbox image would include the compromised base, giving the attacker code execution inside the container on every deploy. |
| **Suggested fix**          | Pin the base image by digest, e.g. `FROM node:26.12.1-trixie-slim@sha256:<digest>`. The TODO file (`docs/TODO.md` line 34) already flags this as an open [Agent] task.                                                                     |

**Analysis:** The comment on lines 6-8 acknowledges that the base image tag should be checked against Void's sandbox guide when Void is upgraded. Pinning by digest is the standard hardening practice and is already recommended in the TODO.

---

## Finding 3: Cloudflare Sandbox shim image not pinned by digest

| Field                      | Value                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Severity**               | low                                                                                                                                                                                                                 |
| **File**                   | `sandbox/Dockerfile:15`                                                                                                                                                                                             |
| **What an attacker needs** | Compromise of Docker Hub (or the `cloudflare/sandbox` image maintainer) to push a malicious shim binary.                                                                                                            |
| **Exploit scenario**       | Similar to Finding 2. The `sandbox-shim` binary from `docker.io/cloudflare/sandbox:1.0.3` is copied into the GC image. If the source image is replaced, the shim could be backdoored.                               |
| **Suggested fix**          | Pin by digest: `COPY --from=docker.io/cloudflare/sandbox:1.0.3@sha256:<digest> /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim`. The TODO file (`docs/TODO.md` line 33) flags this as an open [Agent] task. |

**Analysis:** The TECH_STACK notes (section 8.8, trap 9.8) warn about sandbox shim version drift. The Dockerfile comment says to check against `node_modules/void/docs/guide/sandboxes.md` on Void upgrade. The `sandbox-shim` is a critical binary — it bridges the Void sandbox API to the container's filesystem and process lifecycle. Pinning by digest prevents supply-chain attacks.

---

## Finding 4: Remote URL passed as script argument — theoretically injectable if validation is bypassed

| Field                      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Severity**               | low                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **File**                   | `scripts/gc-mark.sh:22,36`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **What an attacker needs** | A repo name that bypasses the namespace/repo validation in `server/names.ts` to inject shell metacharacters into the remote URL.                                                                                                                                                                                                                                                                                                                                         |
| **Exploit scenario**       | If a malicious repo name like `foo;rm -rf /` were to pass validation, `gc-mark.sh` would receive it as `$1` and pass it to `git clone --mirror "$remote" "$work/mirror.git"`. The double quotes protect against word splitting, but an attacker could potentially craft a URL that git interprets as a local path or that triggers unexpected git behavior. However, the current validation (letter/digit start, `[a-zA-Z0-9._-]` only) blocks all shell metacharacters. |
| **Suggested fix**          | The current validation is adequate. No change needed as long as `server/names.ts` validation is enforced on all code paths that create or accept repo names.                                                                                                                                                                                                                                                                                                             |

**Analysis:** The remote URL is constructed in `crons/gc.ts:23` as `https://{accountId}.artifacts.cloudflare.net/git/{namespace}/{repo}.git`. The namespace and repo are validated by `server/names.ts` (SPEC 6). The URL is passed as a single argument to the script (line 22: `remote="${1:?usage: gc-mark.sh <remote url>}"`) and then to `git clone --mirror "$remote" "$work/mirror.git"` (line 36). The double quotes prevent word splitting and glob expansion. The validation rules allow only `[a-zA-Z0-9._-]` characters, which cannot contain shell metacharacters. This is sound.

---

## Finding 5: Token passed through environment variables using `GIT_CONFIG_*`

| Field                      | Value                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Severity**               | low                                                                                                                                                                                                                                                                                                                                                                                          |
| **File**                   | `scripts/gc-mark.sh:28-34`                                                                                                                                                                                                                                                                                                                                                                   |
| **What an attacker needs** | Process listing access or stdout capture inside the container.                                                                                                                                                                                                                                                                                                                               |
| **Exploit scenario**       | The token is set via `GIT_CONFIG_VALUE_0="Authorization: Bearer ${GC_READ_TOKEN}"`. This is safer than passing the token on the command line (which would appear in `ps`), but the token is still in the process environment. Inside the sandbox, this is acceptable because the container is destroyed after each run and the token is only visible to the `bash` process and its children. |
| **Suggested fix**          | Current approach is adequate. The comment on line 17-18 correctly states: "The token goes to git through the environment (GIT_CONFIG_*), so it never appears in a command line, `ps`, or this script's output."                                                                                                                                                                              |

**Analysis:** The `GIT_CONFIG_*` approach is the recommended way to pass credentials to git. It avoids the token appearing in `/proc/*/cmdline` and is cleaned up when the container is destroyed. The `gc-run.ts` code (line 82) passes the token as a single env var `GC_READ_TOKEN`, and the shell script converts it to git's config format. The token is redacted in error messages (line 86: `replaceAll(token, "[token]")`).

---

## What was checked and found sound

1. **Command injection via repo names.** The namespace/repo validation in `server/names.ts` (SPEC 6) restricts characters to `[a-zA-Z0-9._-]`, which cannot contain shell metacharacters. The remote URL is constructed server-side from validated inputs and passed as a single quoted argument to the script.

2. **Token exposure.** The `GC_READ_TOKEN` is passed through the environment (not the command line), redacted in error messages (gc-run.ts:86, 93), and the sandbox container is destroyed after each run (gc-run.ts:128).

3. **Image pinning.** The GC container image is pinned by digest in `void.config.ts:40` (`@sha256:aeede1e1ddad16fe...`). This prevents the deployed image from being swapped without a new deploy.

4. **Sandbox isolation.** The sandbox uses a dedicated container name (`hoard-gc-sandbox`, void.config.ts:38) to avoid conflicts with other workers. The instance type is `basic` (1 GiB RAM, 4 GB disk), appropriate for cloning pointer-file-only repos.

5. **Script safety.** `gc-mark.sh` uses `set -euo pipefail` (line 20), runs in a `mktemp -d` directory (line 23) cleaned up by a trap (line 24), and disables system git config (line 27). Any failure exits non-zero with no partial output on stdout.

6. **Sandbox API usage.** `sandbox.run()` in gc-run.ts:81 passes arguments as an array `["/usr/local/bin/gc-mark", deps.remoteUrl(...)]`, so the sandbox framework handles argument escaping correctly.

7. **No direct exec/spawn in gc-run.ts.** The file uses the `SandboxLike` interface (line 26-32), which is a dependency-injected abstraction. The actual sandbox startup (crons/gc.ts:28-31) imports from `void/sandbox` and configures `enableInternet: true`. No child_process or shell commands are called directly in the reviewed code.

8. **Time budgeting.** The mark step has a 5-minute timeout (gc-run.ts:22) and a 10-minute total budget (gc-run.ts:21) before the sweep begins. The sandbox is destroyed in a `finally` block (gc-run.ts:128) regardless of outcome.
