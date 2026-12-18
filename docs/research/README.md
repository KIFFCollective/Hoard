# Research archive

Studies kept for reference. Neither is a specification; decisions live in `../DECISIONS.md` and
current work in `../TODO.md`.

## `cost-model/`

What hoard costs per month at 100, 1,000 and 10,000 repositories, with 1, 10 and 100 TB of stored
LFS data, at low, typical and heavy activity (2026-12-06, list prices). `cost-estimate.py` next to
the doc regenerates every table when a price or assumption changes.

## `security-review-qwen/`

An independent review of the Worker by a non-Anthropic model (Qwen 3.6 on local hardware,
2026-12-06), and the verified triage of its findings. `SECURITY-VERIFIED.md` is the outcome: which
findings were real, at what severity, and what was done. The batched fixes that followed are
recorded in `../archive/FINDINGS.md` and `../DECISIONS.md`.

The raw reviews are kept as the record of the review itself, including the false positives; they
are not maintained.
