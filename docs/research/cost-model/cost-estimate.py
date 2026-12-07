"""Monthly cost model for hoard at 100 / 1,000 / 10,000 repos x 1 / 10 / 100 TB of LFS data.

Research aid, not part of hoard. Change the PRICES or PROFILES below and run:
    python cost-estimate.py > cost-estimate-tables.md
Prices read 2026-12-06 (see cost-estimate.md for sources). All amounts in USD per month.
"""

import math

# ---------------------------------------------------------------- prices (list, 2026-12-06)
PRICES = {
    "workers_base": 5.00,  # Workers Paid subscription
    "workers_req_incl": 10e6,
    "workers_req_per_m": 0.30,
    "workers_cpu_incl_ms": 30e6,
    "workers_cpu_per_m_ms": 0.02,
    "r2_storage_incl_gb": 10,
    "r2_storage_per_gb": 0.015,
    "r2_a_incl": 1e6,
    "r2_a_per_m": 4.50,
    "r2_b_incl": 10e6,
    "r2_b_per_m": 0.36,
    "art_ops_incl": 10_000,
    "art_ops_per_k": 0.15,
    "art_storage_incl_gb": 1,
    "art_storage_per_gb": 0.50,
    "art_token_ratio": 5,  # 5 token operations = 1 billed operation
    "ctr_mem_incl_gib_s": 25 * 3600,
    "ctr_mem_per_gib_s": 0.0000025,
    "ctr_cpu_incl_vcpu_s": 375 * 60,
    "ctr_cpu_per_vcpu_s": 0.000020,
    "ctr_disk_incl_gb_s": 200 * 3600,
    "ctr_disk_per_gb_s": 0.00000007,
    "do_req_incl": 1e6,
    "do_req_per_m": 0.15,
    "do_dur_incl_gb_s": 400_000,
    "do_dur_per_m_gb_s": 12.50,
    "gh_storage_per_gib": 0.07,
    "gh_bandwidth_per_gib": 0.0875,
    "gh_incl_gib": 250,  # Team / Enterprise Cloud: 250 GiB storage and 250 GiB bandwidth
}

# ---------------------------------------------------------------- activity profiles (per repo per month)
PROFILES = {
    "low": dict(
        pushes=4, pulls=20, up_per_push=1, down_per_pull=2,
        git_repo_mb=10, gc_minutes=0.5, token_mints=1,
    ),
    "typical": dict(
        pushes=20, pulls=100, up_per_push=2, down_per_pull=5,
        git_repo_mb=50, gc_minutes=1, token_mints=4,
    ),
    "heavy": dict(
        pushes=100, pulls=1000, up_per_push=5, down_per_pull=10,
        git_repo_mb=200, gc_minutes=3, token_mints=100,
    ),
}

# Shared assumptions (all profiles)
COMMON = dict(
    avg_object_mb=50,        # average LFS object size
    worker_req_per_push=4,   # info/refs, receive-pack, LFS locks/verify, LFS batch
    worker_req_per_pull=4,   # info/refs, upload-pack ls-refs, upload-pack fetch, LFS batch
    cpu_ms_per_req=5,        # streaming passthrough and presigning are light
    gc_runs_per_month=52 / 12,
    gc_vcpu=0.25,            # Containers "basic": 1/4 vCPU, 1 GiB, 4 GB disk
    gc_mem_gib=1,
    gc_disk_gb=4,
    gc_do_gb=0.128,          # the sandbox's Durable Object, active while the container runs
    gc_do_req_per_repo=3,    # start, run, destroy (rough)
    gc_repos_per_list_op=100,  # Artifacts repo listing page (treated as one billed op per page)
    garbage_fraction=0.2,    # share of uploaded objects that later become unreferenced
)

REPOS = [100, 1_000, 10_000]
TB = [1, 10, 100]
GB_PER_TB = 1000  # R2 bills decimal GB


def over(units, included):
    return max(0.0, units - included)


def ceil_m(units):
    """R2 and Durable Objects round billable usage up to the next million."""
    return math.ceil(units / 1e6) if units > 0 else 0


def ceil_gb(gb):
    return math.ceil(gb) if gb > 0 else 0


def cell(repos, tb, prof, p=PRICES, c=COMMON):
    stored_gb = tb * GB_PER_TB
    objects_stored = stored_gb * 1000 / c["avg_object_mb"]
    pushes = repos * prof["pushes"]
    pulls = repos * prof["pulls"]
    uploads = pushes * prof["up_per_push"]          # presigned PUTs (Class A)
    downloads = pulls * prof["down_per_pull"]       # presigned GETs (Class B)
    batch_heads = uploads + downloads               # one R2 HEAD per object in a batch (Class B)

    # GC, per month
    runs = c["gc_runs_per_month"]
    gc_repo_runs = repos * runs
    objects_per_repo = objects_stored / repos
    gc_lists = gc_repo_runs * max(1, math.ceil(objects_per_repo / 1000))  # Class A
    garbage = uploads * c["garbage_fraction"]
    gc_heads = garbage                              # Class B, recheck before the move
    gc_copies = garbage                             # Class A, CopyObject to .trash/
    trash_gb = garbage * c["avg_object_mb"] / 1000  # held ~30 extra days in .trash/

    # R2
    r2_storage_gb = stored_gb + trash_gb
    r2_storage = ceil_gb(over(r2_storage_gb, p["r2_storage_incl_gb"])) * p["r2_storage_per_gb"]
    class_a = uploads + gc_lists + gc_copies
    class_b = downloads + batch_heads + gc_heads
    r2_a = ceil_m(over(class_a, p["r2_a_incl"])) * p["r2_a_per_m"]
    r2_b = ceil_m(over(class_b, p["r2_b_incl"])) * p["r2_b_per_m"]

    # Workers
    req = pushes * c["worker_req_per_push"] + pulls * c["worker_req_per_pull"]
    cpu = req * c["cpu_ms_per_req"]
    workers = (over(req, p["workers_req_incl"]) / 1e6 * p["workers_req_per_m"]
               + over(cpu, p["workers_cpu_incl_ms"]) / 1e6 * p["workers_cpu_per_m_ms"])

    # Artifacts
    ops_users = pushes + pulls + repos * prof["token_mints"] / p["art_token_ratio"]
    ops_gc = gc_repo_runs * (1 + 1 / p["art_token_ratio"]) + runs * math.ceil(repos / c["gc_repos_per_list_op"])
    art_ops = over(ops_users + ops_gc, p["art_ops_incl"]) / 1000 * p["art_ops_per_k"]
    git_gb = repos * prof["git_repo_mb"] / 1000
    art_storage = over(git_gb, p["art_storage_incl_gb"]) * p["art_storage_per_gb"]

    # GC container + its Durable Object
    secs = gc_repo_runs * prof["gc_minutes"] * 60
    ctr = (over(secs * c["gc_mem_gib"], p["ctr_mem_incl_gib_s"]) * p["ctr_mem_per_gib_s"]
           + over(secs * c["gc_vcpu"], p["ctr_cpu_incl_vcpu_s"]) * p["ctr_cpu_per_vcpu_s"]
           + over(secs * c["gc_disk_gb"], p["ctr_disk_incl_gb_s"]) * p["ctr_disk_per_gb_s"])
    do = (ceil_m(over(gc_repo_runs * c["gc_do_req_per_repo"], p["do_req_incl"])) * p["do_req_per_m"]
          + ceil_m(over(secs * c["gc_do_gb"], p["do_dur_incl_gb_s"])) * p["do_dur_per_m_gb_s"])
    gc_total = ctr + do  # GC's R2 and Artifacts usage is already inside those lines

    lines = {
        "Workers Paid base": p["workers_base"],
        "R2 storage": r2_storage,
        "R2 Class A": r2_a,
        "R2 Class B": r2_b,
        "Workers usage": workers,
        "Artifacts ops": art_ops,
        "Artifacts storage": art_storage,
        "GC container + DO": gc_total,
    }
    total = sum(lines.values())
    dominant = max(lines, key=lines.get)

    down_gib = downloads * c["avg_object_mb"] / 1024
    gh = (over(stored_gb * 1000 / 1024, p["gh_incl_gib"]) * p["gh_storage_per_gib"]
          + over(down_gib, p["gh_incl_gib"]) * p["gh_bandwidth_per_gib"])

    return dict(
        lines=lines, total=total, dominant=dominant, gh=gh,
        volumes=dict(
            pushes=pushes, pulls=pulls, uploads=uploads, downloads=downloads,
            class_a=class_a, class_b=class_b, worker_req=req,
            art_ops=ops_users + ops_gc, art_ops_gc=ops_gc, git_gb=git_gb,
            gc_container_hours=secs / 3600, upload_tb=uploads * c["avg_object_mb"] / 1e6,
            download_tb=downloads * c["avg_object_mb"] / 1e6,
            gc_lists=gc_lists,
        ),
    )


def money(x):
    if x >= 100:
        return f"${x:,.0f}"
    return f"${x:,.2f}"


def total_table(profile):
    prof = PROFILES[profile]
    out = [f"| {profile} | " + " | ".join(f"{t} TB" for t in TB) + " |",
           "| --- | " + " | ".join("---:" for _ in TB) + " |"]
    for r in REPOS:
        row = [money(cell(r, t, prof)["total"]) for t in TB]
        out.append(f"| {r:,} repos | " + " | ".join(row) + " |")
    return "\n".join(out)


def breakdown_table(profile):
    prof = PROFILES[profile]
    names = list(cell(100, 1, prof)["lines"].keys())
    head = "| Repos | TB | " + " | ".join(names) + " | Total | Largest line |"
    sep = "| ---: | ---: | " + " | ".join("---:" for _ in names) + " | ---: | --- |"
    out = [head, sep]
    for r in REPOS:
        for t in TB:
            res = cell(r, t, prof)
            vals = " | ".join(money(res["lines"][n]) for n in names)
            out.append(f"| {r:,} | {t} | {vals} | **{money(res['total'])}** | {res['dominant']} |")
    return "\n".join(out)


def volume_table(profile):
    prof = PROFILES[profile]
    out = ["| Repos | Worker requests | Artifacts ops (of which GC) | Artifacts git GB | R2 Class A | R2 Class B "
           "| GC container-hours | LFS uploaded TB | LFS downloaded TB |",
           "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for r in REPOS:
        v = cell(r, 10, prof)["volumes"]
        out.append(
            f"| {r:,} | {v['worker_req']:,.0f} | {v['art_ops']:,.0f} ({v['art_ops_gc']:,.0f}) | {v['git_gb']:,.0f} "
            f"| {v['class_a']:,.0f} | {v['class_b']:,.0f} | {v['gc_container_hours']:,.0f} "
            f"| {v['upload_tb']:,.2f} | {v['download_tb']:,.1f} |")
    return "\n".join(out)


def github_table(profile):
    prof = PROFILES[profile]
    out = [f"| {profile} | " + " | ".join(f"{t} TB hoard / GitHub" for t in TB) + " |",
           "| --- | " + " | ".join("---:" for _ in TB) + " |"]
    for r in REPOS:
        row = []
        for t in TB:
            res = cell(r, t, prof)
            row.append(f"{money(res['total'])} / {money(res['gh'])}")
        out.append(f"| {r:,} repos | " + " | ".join(row) + " |")
    return "\n".join(out)


if __name__ == "__main__":
    for prof in PROFILES:
        print(f"### Totals, {prof} activity\n\n{total_table(prof)}\n")
    for prof in PROFILES:
        print(f"### Breakdown, {prof} activity\n\n{breakdown_table(prof)}\n")
    for prof in PROFILES:
        print(f"### Monthly volumes behind the {prof} numbers (at 10 TB; only GC list calls change with TB)\n\n{volume_table(prof)}\n")
    for prof in PROFILES:
        print(f"### hoard vs GitHub LFS (storage + download bandwidth only), {prof} activity\n\n{github_table(prof)}\n")
