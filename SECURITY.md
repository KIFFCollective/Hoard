# Security

## Reporting a vulnerability

Please report it privately, not in a public issue: open the repository's **Security** tab
and choose **Report a vulnerability**.

Say what is affected, how to reproduce it and what an attacker gains. Never include real
tokens, passwords or signed URLs.

This is a small volunteer project. Expect an answer within a couple of weeks.

## Supported versions

Only the latest release, or `main` until a newer release exists. hoard is experimental
(see the Status section of the README), so do not keep data in it that exists nowhere
else.

## What matters most here

hoard sits in front of Cloudflare Artifacts and R2, so the most useful reports concern:

- reading or writing a repo, or its LFS files, without a valid token for that repo;
- using the admin, garbage collection or MCP routes without their tokens;
- one namespace or repo reaching another one's data;
- secrets or token values appearing in logs, errors or responses;
- the garbage collection sandbox deleting files that are still referenced.

If you run your own copy: keep `ADMIN_TOKEN`, `GC_TOKEN` and the R2 and Artifacts
credentials private and backed up, give the Artifacts API token the narrowest scope it
needs, and keep your copy up to date. The README has a Security notes section.
