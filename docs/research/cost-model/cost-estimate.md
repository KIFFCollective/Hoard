# hoard monthly cost estimate: 100 to 10,000 repos, 1 to 100 TB of LFS data

Research only, 2026-12-06. Prices are list prices read on 2026-12-06 (sources at
the end). All figures are USD per month, before tax, for one Cloudflare account that runs
only hoard. The numbers come from `cost-estimate.py` next to this file: change a price or an
assumption there and run `python cost-estimate.py` to get every table again.

## 1. Totals (3 x 3)

Typical activity (the headline table):

| typical      | 1 TB | 10 TB | 100 TB |
| ------------ | ---: | ----: | -----: |
| 100 repos    |  $23 |  $158 | $1,508 |
| 1,000 repos  |  $69 |  $204 | $1,554 |
| 10,000 repos | $537 |  $672 | $2,022 |

Low and heavy activity (same storage, different per-repo traffic, section 3):

| low          | 1 TB | 10 TB | 100 TB |
| ------------ | ---: | ----: | -----: |
| 100 repos    |  $20 |  $155 | $1,505 |
| 1,000 repos  |  $28 |  $163 | $1,513 |
| 10,000 repos | $127 |  $262 | $1,612 |

| heavy        |   1 TB |  10 TB | 100 TB |
| ------------ | -----: | -----: | -----: |
| 100 repos    |    $52 |   $187 | $1,537 |
| 1,000 repos  |   $371 |   $506 | $1,856 |
| 10,000 repos | $3,640 | $3,775 | $5,125 |

## 2. Breakdown per line

"GC" is the weekly garbage collection run's container and Durable Object time. GC's R2 and
Artifacts usage is counted inside the R2 and Artifacts lines. "Workers usage" is requests and
CPU above the Workers Paid allowance.

### Typical

|  Repos |  TB |  Base | R2 storage | R2 Class A | R2 Class B | Workers usage | Artifacts ops | Artifacts storage |     GC |  Total | Largest line      |
| -----: | --: | ----: | ---------: | ---------: | ---------: | ------------: | ------------: | ----------------: | -----: | -----: | ----------------- |
|    100 |   1 | $5.00 |     $15.45 |      $0.00 |      $0.00 |         $0.00 |         $0.39 |             $2.00 |  $0.00 | $22.84 | R2 storage        |
|    100 |  10 | $5.00 |       $150 |      $0.00 |      $0.00 |         $0.00 |         $0.39 |             $2.00 |  $0.00 |   $158 | R2 storage        |
|    100 | 100 | $5.00 |     $1,500 |      $0.00 |      $0.00 |         $0.00 |         $0.39 |             $2.00 |  $0.00 | $1,508 | R2 storage        |
|  1,000 |   1 | $5.00 |     $20.85 |      $0.00 |      $0.00 |         $0.00 |        $17.41 |            $24.50 |  $1.30 | $69.05 | Artifacts storage |
|  1,000 |  10 | $5.00 |       $156 |      $0.00 |      $0.00 |         $0.00 |        $17.41 |            $24.50 |  $1.30 |   $204 | R2 storage        |
|  1,000 | 100 | $5.00 |     $1,506 |      $0.00 |      $0.00 |         $0.00 |        $17.41 |            $24.50 |  $1.30 | $1,554 | R2 storage        |
| 10,000 |   1 | $5.00 |     $74.85 |      $0.00 |      $0.36 |         $0.00 |          $188 |              $250 | $19.50 |   $537 | Artifacts storage |
| 10,000 |  10 | $5.00 |       $210 |      $0.00 |      $0.36 |         $0.00 |          $188 |              $250 | $19.50 |   $672 | Artifacts storage |
| 10,000 | 100 | $5.00 |     $1,560 |      $0.00 |      $0.36 |         $0.00 |          $188 |              $250 | $19.50 | $2,022 | R2 storage        |

### Low

|  Repos |  TB |  Base | R2 storage | R2 Class A | R2 Class B | Workers usage | Artifacts ops | Artifacts storage |    GC |  Total | Largest line      |
| -----: | --: | ----: | ---------: | ---------: | ---------: | ------------: | ------------: | ----------------: | ----: | -----: | ----------------- |
|    100 |   1 | $5.00 |     $14.91 |      $0.00 |      $0.00 |         $0.00 |         $0.00 |             $0.00 | $0.00 | $19.91 | R2 storage        |
|    100 |  10 | $5.00 |       $150 |      $0.00 |      $0.00 |         $0.00 |         $0.00 |             $0.00 | $0.00 |   $155 | R2 storage        |
|    100 | 100 | $5.00 |     $1,500 |      $0.00 |      $0.00 |         $0.00 |         $0.00 |             $0.00 | $0.00 | $1,505 | R2 storage        |
|  1,000 |   1 | $5.00 |     $15.45 |      $0.00 |      $0.00 |         $0.00 |         $2.92 |             $4.50 | $0.30 | $28.17 | R2 storage        |
|  1,000 |  10 | $5.00 |       $150 |      $0.00 |      $0.00 |         $0.00 |         $2.92 |             $4.50 | $0.30 |   $163 | R2 storage        |
|  1,000 | 100 | $5.00 |     $1,500 |      $0.00 |      $0.00 |         $0.00 |         $2.92 |             $4.50 | $0.30 | $1,513 | R2 storage        |
| 10,000 |   1 | $5.00 |     $20.85 |      $0.00 |      $0.00 |         $0.00 |        $42.66 |            $49.50 | $9.39 |   $127 | Artifacts storage |
| 10,000 |  10 | $5.00 |       $156 |      $0.00 |      $0.00 |         $0.00 |        $42.66 |            $49.50 | $9.39 |   $262 | R2 storage        |
| 10,000 | 100 | $5.00 |     $1,506 |      $0.00 |      $0.00 |         $0.00 |        $42.66 |            $49.50 | $9.39 | $1,612 | R2 storage        |

### Heavy

|  Repos |  TB |  Base | R2 storage | R2 Class A | R2 Class B | Workers usage | Artifacts ops | Artifacts storage |     GC |  Total | Largest line  |
| -----: | --: | ----: | ---------: | ---------: | ---------: | ------------: | ------------: | ----------------: | -----: | -----: | ------------- |
|    100 |   1 | $5.00 |     $22.35 |      $0.00 |      $0.00 |         $0.00 |        $15.38 |             $9.50 |  $0.00 | $52.23 | R2 storage    |
|    100 |  10 | $5.00 |       $157 |      $0.00 |      $0.00 |         $0.00 |        $15.38 |             $9.50 |  $0.00 |   $187 | R2 storage    |
|    100 | 100 | $5.00 |     $1,507 |      $0.00 |      $0.00 |         $0.00 |        $15.38 |             $9.50 |  $0.00 | $1,537 | R2 storage    |
|  1,000 |   1 | $5.00 |     $89.85 |      $0.00 |      $3.96 |         $0.00 |          $167 |            $99.50 |  $5.34 |   $371 | Artifacts ops |
|  1,000 |  10 | $5.00 |       $225 |      $0.00 |      $3.96 |         $0.00 |          $167 |            $99.50 |  $5.34 |   $506 | R2 storage    |
|  1,000 | 100 | $5.00 |     $1,575 |      $0.00 |      $3.96 |         $0.00 |          $167 |            $99.50 |  $5.34 | $1,856 | R2 storage    |
| 10,000 |   1 | $5.00 |       $765 |     $27.00 |     $70.56 |        $14.00 |        $1,686 |            $1,000 | $72.46 | $3,640 | Artifacts ops |
| 10,000 |  10 | $5.00 |       $900 |     $27.00 |     $70.56 |        $14.00 |        $1,686 |            $1,000 | $72.46 | $3,775 | Artifacts ops |
| 10,000 | 100 | $5.00 |     $2,250 |     $27.00 |     $70.56 |        $14.00 |        $1,686 |            $1,000 | $72.46 | $5,125 | R2 storage    |

R2 storage in a cell is the scenario's stored TB plus the `.trash/` copies of objects GC moved
that month (section 4, "trash"). In the heavy 10,000 repo rows the trash is about 50 TB, so R2
storage is well above $15 per TB there.

### Monthly volumes behind the numbers (at 10 TB; only GC list calls change with TB)

| Profile |  Repos | Worker requests | Artifacts ops (GC part) | Artifacts git GB | R2 Class A |  R2 Class B | GC container-hours | LFS uploaded TB | LFS downloaded TB |
| ------- | -----: | --------------: | ----------------------: | ---------------: | ---------: | ----------: | -----------------: | --------------: | ----------------: |
| low     |    100 |           9,600 |             2,944 (524) |                1 |      1,347 |       8,480 |                  4 |            0.02 |               0.2 |
| low     |  1,000 |          96,000 |          29,443 (5,243) |               10 |      9,133 |      84,800 |                 36 |            0.20 |               2.0 |
| low     | 10,000 |         960,000 |        294,433 (52,433) |              100 |     91,333 |     848,000 |                361 |            2.00 |                20 |
| typical |    100 |          48,000 |            12,604 (524) |                5 |      5,667 |     104,800 |                  7 |            0.20 |               2.5 |
| typical |  1,000 |         480,000 |         126,043 (5,243) |               50 |     52,333 |   1,048,000 |                 72 |            2.00 |                25 |
| typical | 10,000 |       4,800,000 |      1,260,433 (52,433) |              500 |    523,333 |  10,480,000 |                722 |           20.00 |               250 |
| heavy   |    100 |         440,000 |           112,524 (524) |               20 |     60,867 |   2,060,000 |                 22 |            2.50 |                50 |
| heavy   |  1,000 |       4,400,000 |       1,125,243 (5,243) |              200 |    604,333 |  20,600,000 |                217 |           25.00 |               500 |
| heavy   | 10,000 |      44,000,000 |     11,252,433 (52,433) |            2,000 |  6,043,333 | 206,000,000 |              2,167 |          250.00 |             5,000 |

Consistency warning: where "LFS uploaded TB" per month is larger than the scenario's stored
TB (typical 10,000 repos at 1 or 10 TB; heavy at 1,000 and 10,000 repos at most sizes), that
activity cannot stay at that stored size for long. Read those cells as "this much traffic
against this much data this month", not a steady state. The R2 storage line grows by about
$15 per month for each TB that stays.

## 3. Key takeaways

1. **R2 storage dominates almost everywhere.** It is a flat $15 per TB-month ($0.015 per GB),
   so 1 TB is about $15, 10 TB about $150 and 100 TB about $1,500. Every other line together
   is under $50 a month at 100 repos, and under $50 at 1,000 repos with typical activity.
2. **The per-repo cost is Artifacts, not R2 operations or Workers.** With typical activity
   each repo past the free tiers costs about $0.045 a month: about $0.019 in Artifacts
   operations (126 operations at $0.15 per 1,000) and $0.025 in Artifacts storage (a 50 MB
   Git repo at $0.50 per GB-month). Heavy activity is about $0.27 per repo. So repo count
   matters only at 10,000 repos, or at 1,000 repos with heavy (CI-like) traffic.
3. **Crossover:** with typical activity, per-repo costs equal R2 storage at roughly 300 repos
   per stored TB (1 TB: about 300 repos; 10 TB: about 3,000; 100 TB: about 30,000). Below
   that, cost is about TB x $15 + $5; above it, about repos x $0.045 + TB x $15 + $5.
4. **Artifacts storage costs 33 times R2 per GB** ($0.50 against $0.015). It stays small only
   because LFS keeps the big files out of Git. A repo that commits large binaries to Git
   instead of LFS is the most expensive thing an operator can allow.
5. **Pulls drive Artifacts operations.** Every clone or fetch that downloads a pack is one
   billed operation (FINDINGS B5); hoard's own access checks are free. CI that clones on every
   job is what makes "heavy" expensive: 1,000 pulls per repo per month is $0.15 per repo.
6. **Requests, CPU and R2 operations hardly matter.** Workers usage passes the 10 million
   requests included only at about 20,000 typical repos. R2 Class B passes 10 million at about
   9,500 typical repos, and then costs $0.36 per extra million. Class A stays in the free
   million up to about 19,000 typical repos.
7. **Egress is free.** R2 charges nothing for downloads to the internet, so download volume
   (250 TB a month at 10,000 typical repos) costs only its Class B operations, about $0.36 per
   million objects. This is the whole difference against GitHub LFS (section 6).
8. **GC costs little in money but does not scale as built.** Container time is $0 up to about
   350 typical repos and about $20 a month at 10,000. But B9's scheduled run uses one sandbox,
   one cron run a week, stops starting repos after 10 minutes, and takes about a minute per
   repo: about 10 repos per week. At 100 repos a full pass would take 10 weeks; at 10,000 it
   needs about 167 container-hours a week, which is one container running all week. Covering
   100 or more repos needs parallel sandboxes or more frequent cron runs (a design change; the
   money is the same because billing is per running second). This is the first break point to
   hit, well before any cost one.
9. **Free tiers matter only at the small end**, and they are per account, shared with every
   other project on it (this account already runs paparazzi's container and other Durable
   Objects, and has other R2 buckets). If those projects use the allowances, the numbers here
   are low by up to the included amounts (section 5).

## 4. Assumptions (change them in `cost-estimate.py`)

### Per repo, per month, by profile

| Assumption                                   |   Low | Typical |  Heavy | Why                                                                |
| -------------------------------------------- | ----: | ------: | -----: | ------------------------------------------------------------------ |
| Pushes                                       |     4 |      20 |    100 | One person weekly; a small team daily; a busy team                 |
| Pulls (clones and fetches that get a pack)   |    20 |     100 |  1,000 | Heavy assumes CI cloning on every job                              |
| New LFS objects uploaded per push            |     1 |       2 |      5 | Most pushes change code; some change assets                        |
| LFS objects downloaded per pull              |     2 |       5 |     10 | git-lfs downloads only what the checkout lacks; CI starts empty    |
| Git repo size in Artifacts (pointers + code) | 10 MB |   50 MB | 200 MB | Pointer files are about 130 bytes; size is mostly code and history |
| GC container minutes per repo per run        |   0.5 |       1 |      3 | R8 estimate of 1 minute for a mirror clone and `ls-files`          |
| Repo tokens minted                           |     1 |       4 |    100 | Heavy assumes a token per CI pipeline                              |

### Shared assumptions

- Average LFS object: 50 MB (same as G1). Only used for object counts (GC list calls), trash
  size, and upload and download volume.
- 1 TB = 1,000 GB (R2 bills decimal GB).
- Worker requests per push: 4 (`info/refs`, `git-receive-pack`, LFS `locks/verify`, LFS batch).
  Per pull: 4 (`info/refs`, protocol v2 `ls-refs` and `fetch` POSTs, LFS batch). A batch holds
  up to 100 objects, so one batch per operation at these object counts.
- Worker CPU: 5 ms per request (streaming passthrough and presigning are light). CPU never
  becomes a cost line here: at 44 million heavy requests it is 220 million ms, $3.80.
- LFS transfers go straight between git-lfs and R2 with presigned URLs, so they are not
  Worker requests. Each upload is one `PutObject` (Class A); each download one `GetObject`
  (Class B).
- Each object in an LFS batch costs one R2 `HeadObject` (Class B), for uploads and downloads
  (`server/services/lfs.ts`).
- Artifacts operations: one per push and one per pull (FINDINGS B5); `info/refs` access checks
  are free (B5, SPEC D8). Token mints count 5 to 1 (Artifacts pricing footnote). Repo create,
  fork and delete are rare and left out.
- GC runs 52 / 12 = 4.33 times a month. Per repo per run: one token mint (0.2 operation), one
  mirror clone (1 operation), and one R2 `ListObjects` (Class A) per 1,000 of the repo's
  objects. Per run: one repo listing per 100 repos, counted as one operation each, although
  the pricing page does not list `namespace_list` as billed (conservative).
- Garbage: 20% of uploaded objects later become unreferenced. Each costs one `HeadObject`
  (Class B), one `CopyObject` (Class A) and a free `DeleteObject`, then sits in `.trash/` for
  about 30 days (one extra month of storage); the lifecycle expiry delete is free. The 14 day
  grace period is already inside the stored TB.
- GC container: instance `basic` (1 GiB memory, 1/4 vCPU, 4 GB disk), CPU taken as fully busy
  (an upper bound; CPU is billed on active use). The sandbox's Durable Object is billed for
  128 MB of duration while the container runs, plus about 3 requests per repo.
- Container egress: the mirror clone is ingress, so none.
- Not included: Workers Logs and observability, the container image storage (no price listed,
  R8 question 10), domain costs, the MCP and admin routes (a few requests), the Artifacts
  per-repository charge (section 5), re-uploads caused by the 13 day refresh rule (an object
  older than 13 days that is pushed again is uploaded again: one more Class A and its bytes,
  small next to normal uploads), and tax.

## 5. Formulas

With R repos, S stored GB, and per repo P pushes, L pulls, u objects up per push, d objects
down per pull, g Git MB, m GC minutes, t token mints; W = 4.33 GC runs; N = S x 1000 / 50
stored objects:

```
uploads   U = R*P*u                 downloads D = R*L*d                garbage G = 0.2*U
Class A     = U + R*W*ceil(N/R/1000) + G
Class B     = D + (U + D) + G                         # GETs + batch HEADs + GC rechecks
R2 storage  = ceil(S + G*0.05 - 10) * $0.015          # GB-month, 10 free, rounded up
R2 Class A  = ceil((ClassA - 1M)/1M) * $4.50          # rounded up to the next million
R2 Class B  = ceil((ClassB - 10M)/1M) * $0.36
Workers     = $5 + max(0, 4R(P+L) - 10M)/1M * $0.30 + max(0, 20R(P+L) - 30M)/1M * $0.02
Artifacts ops     = max(0, R(P+L+t/5) + R*W*1.2 + W*ceil(R/100) - 10,000)/1000 * $0.15
Artifacts storage = max(0, R*g/1000 - 1) * $0.50      # GB-month, 1 free
GC seconds  s = R*W*m*60
Containers  = max(0, s*1 - 90,000)*$0.0000025         # GiB-s memory, 25 GiB-h free
            + max(0, s*0.25 - 22,500)*$0.000020       # vCPU-s, 375 vCPU-min free
            + max(0, s*4 - 720,000)*$0.00000007       # GB-s disk, 200 GB-h free
Durable Obj = ceil((3*R*W - 1M)/1M)*$0.15 + ceil((0.128*s - 400,000)/1M)*$12.50
Total       = sum of the above
```

### Break points (where each line starts to cost money)

| Free allowance (per month, per account)    |                  Typical: repos | Low: repos | Heavy: repos | Price after                          |
| ------------------------------------------ | ------------------------------: | ---------: | -----------: | ------------------------------------ |
| Artifacts 1 GB storage                     |                              20 |        100 |            5 | $0.50 per GB-month                   |
| Artifacts 10,000 operations                |                              80 |        340 |            9 | $0.15 per 1,000                      |
| Containers 25 GiB-h / 375 vCPU-min         |                             350 |        700 |          115 | per second (see formulas)            |
| R2 1M Class A                              |                          19,000 |    110,000 |        1,650 | $4.50 per million                    |
| R2 10M Class B                             |                           9,500 |    118,000 |          485 | $0.36 per million                    |
| Workers 10M requests                       |                          20,800 |    104,000 |        2,270 | $0.30 per million                    |
| Durable Objects 400,000 GB-s               |                          12,000 |     24,000 |        4,000 | $12.50 per million GB-s (rounded up) |
| R2 10 GB storage                           | any scenario here (1 TB and up) |            |              | $0.015 per GB-month                  |
| GC capacity as built (about 10 repos/week) |                              10 |         20 |            3 | Design change, not money             |

Rounding: R2 and Durable Objects round billable usage up to the next unit (a million
operations, a GB-month, a million GB-s), which is why the DO line jumps by $12.50 steps and why
small overages show as $0.36 or $4.50. The Artifacts page states no rounding rule; the model
does not round.

## 6. Sanity check against GitHub LFS

GitHub replaced the old $5 data packs (50 GB storage + 50 GB bandwidth) with metered billing:
$0.07 per GiB-month of storage and $0.0875 per GiB downloaded, after 250 GiB of each on Team and
Enterprise Cloud (10 GiB on Free and Pro). This compares only LFS storage and download
bandwidth against hoard's whole bill; GitHub seats and Git hosting are not counted, which
favors GitHub.

| typical      | 1 TB: hoard / GitHub | 10 TB: hoard / GitHub | 100 TB: hoard / GitHub |
| ------------ | -------------------: | --------------------: | ---------------------: |
| 100 repos    |           $23 / $243 |           $158 / $858 |        $1,508 / $7,010 |
| 1,000 repos  |         $69 / $2,165 |         $204 / $2,780 |        $1,554 / $8,933 |
| 10,000 repos |       $537 / $21,391 |        $672 / $22,007 |       $2,022 / $28,159 |

Storage alone is 4.7 times dearer on GitHub ($0.07 per GiB against $0.015 per GB); download
bandwidth is the bigger gap, because R2 egress is free. GitHub LFS alone costs 2.5 to 14 times
hoard's whole bill at low activity, 4.6 to 40 times at typical, and 7 to 117 times at heavy
(the ratio is smallest where storage dominates, largest where downloads do).

## 7. Caveats and open points

- Billing evidence: Artifacts billing started 2026-11-19. B5 matched usage events to
  operations but no invoice has been checked yet (TODO "Recheck Artifacts operations against
  the first invoice"). Until then, the per-repo Artifacts lines are estimates.
- Unknown whether a `git fetch` that finds nothing new is billed as a `pull`. B5 saw no event
  for `info/refs` alone, but a protocol v2 fetch also POSTs `ls-refs`. CI that polls with
  `git fetch` could add operations; worth one probe with `scripts/b5-usage.sh`.
- `namespace_get` and `namespace_list` produce usage events but are not named on the pricing
  page; counted here as billed (conservative; a few hundred operations a month at most).
- Artifacts per-repository charge: 100,000 repos included, then $0.01 per repo, not billed yet
  (Cloudflare will notify first). No scenario here passes 100,000.
- Artifacts repos are capped at 1 GB, so the heavy profile's 200 MB per repo is well inside.
- R2 Infrequent Access ($0.01 per GB-month) would cut the dominant line by a third for cold
  data, but has no free tier, $0.01 per GB retrieval, $9.00 per million Class A and $0.90 per
  million Class B, a minimum storage duration, and hoard does not use it today. A design
  question, not a price change.
- Free tiers are account-wide (section 3, point 9).
- GitHub's per-GiB prices are not on its LFS billing concept page (which points to the
  pricing calculator); they come from GitHub's billing docs and its 2024 changelog. Treat as
  VERIFY, as G1 did.

## Sources (all read 2026-12-06)

- R2 pricing, https://developers.cloudflare.com/r2/pricing/ (page updated 2026-10-30): Standard
  storage $0.015 per GB-month, Class A $4.50 per million, Class B $0.36 per million; free 10
  GB-month, 1 million Class A, 10 million Class B; "no charges for egress bandwidth for any
  storage class"; rounding up to the next billing unit; Infrequent Access rates.
- Workers pricing, https://developers.cloudflare.com/workers/platform/pricing/: Workers Paid $5
  per month with 10 million requests (then $0.30 per million) and 30 million CPU ms (then $0.02
  per million ms).
- Artifacts pricing, https://developers.cloudflare.com/artifacts/platform/pricing/ (page
  modified 2026-11-19): Workers Paid only; 10,000 operations included, then $0.15 per 1,000;
  1 GB-month included, then $0.50 per GB-month; billing from 2026-11-19; pulls (clones and
  fetches), pushes, creates, forks and deletes are 1 operation each, content reads 100:1, token
  operations 5:1; repositories 100,000 included then $0.01 each, not yet billed.
- Containers pricing, https://developers.cloudflare.com/containers/platform/pricing/: per 10 ms
  while running; included 25 GiB-hours memory, 375 vCPU-minutes, 200 GB-hours disk; then
  $0.0000025 per GiB-second, $0.000020 per vCPU-second, $0.00000007 per GB-second; memory and
  disk billed on provisioned size, CPU on active use; egress $0.025 per GB after 1 TB (North
  America and Europe). Instance `basic` sizes from the Containers limits page (FINDINGS R8).
- Durable Objects pricing, https://developers.cloudflare.com/durable-objects/platform/pricing/:
  Paid plan 1 million requests then $0.15 per million; 400,000 GB-s then $12.50 per million
  GB-s, rounded up to the next unit.
- GitHub LFS, https://docs.github.com/en/billing/concepts/product-billing/git-lfs: included
  10 GiB (Free, Pro) and 250 GiB (Team, Enterprise Cloud) of storage and bandwidth; data packs
  removed in favor of metered billing. Rates $0.07 per GiB-month and $0.0875 per GiB from
  GitHub's billing docs (web search 2026-12-06) and
  https://github.blog/changelog/2024-06-03-new-enterprise-accounts-have-metered-billing-for-git-lfs/.
- hoard evidence: FINDINGS G1 section 3 (first estimate), B5 (access checks are not Artifacts
  events), R8 and B9 (GC design, container estimate, weekly cron), "Unknown namespaces"
  (`namespace_get` is an event); SPEC D8; `scripts/b5-usage.sh`.
