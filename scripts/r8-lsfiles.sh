#!/usr/bin/env bash
# R8 local experiment: which LFS oids does `git lfs ls-files --all` report on a bare
# mirror clone? Local only, no network. Usage: bash scripts/r8-lsfiles.sh <empty work dir>
set -euo pipefail
W="$1"; rm -rf "$W"; mkdir -p "$W"; cd "$W"
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
git init -q --bare server.git
git init -q -b main work; cd work
git config lfs.url "file://$W/lfs-unused"   # pointers only; objects never leave
git lfs track "*.bin" >/dev/null; git add .gitattributes; git commit -qm attrs
oid() { git lfs pointer --file="$1" 2>/dev/null | sed -n 's/^oid sha256://p'; }
echo v1 > f.bin; git add f.bin; git commit -qm v1; V1=$(oid f.bin)
echo v2 > f.bin; git add f.bin; git commit -qm v2; V2=$(oid f.bin)     # V1 now only in history
git rm -q f.bin; git commit -qm "rm f"                                   # V2 now only in history
git checkout -qb side; echo side > s.bin; git add s.bin; git commit -qm side; SIDE=$(oid s.bin)
git checkout -q main
git checkout -qb tagonly; echo tag > t.bin; git add t.bin; git commit -qm tag; TAG=$(oid t.bin); git tag v-tag
git checkout -q main; git branch -qD tagonly
git checkout -qb gone; echo gone > g.bin; git add g.bin; git commit -qm gone; GONE=$(oid g.bin)
git checkout -q main
echo cur > c.bin; git add c.bin; git commit -qm cur; CUR=$(oid c.bin)
git -c lfs.allowincompletepush=true push -q --no-verify "$W/server.git" main side gone v-tag 2>/dev/null
git push -q --no-verify "$W/server.git" :gone      # delete branch "gone" on the server
cd "$W"; git clone -q --mirror server.git mirror.git
cd mirror.git
echo "refs on mirror:"; git for-each-ref --format='  %(refname)'
git lfs ls-files --all --long | awk '{print $1}' | sort > ../all.txt
git lfs ls-files --long | awk '{print $1}' | sort > ../head.txt
for n in V1 V2 SIDE TAG GONE CUR; do
  o=${!n}; printf '%-5s --all:%-3s HEAD-only:%-3s\n' "$n" "$(grep -qx "$o" ../all.txt && echo yes || echo no)" "$(grep -qx "$o" ../head.txt && echo yes || echo no)"
done
echo "json sample:"; git lfs ls-files --all --json | head -c 300; echo
