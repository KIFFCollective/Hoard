# The image of the weekly garbage collection run (B9, FINDINGS R8): git and git-lfs, plus
# the helper Void's sandbox needs. Built with Docker once per change and pushed to the
# account's Cloudflare registry; void.config.ts points at the digest it prints, so a normal
# `pnpm run deploy` builds nothing. See README, "Garbage collection".
#
# Both base images are pinned by digest. When Void is upgraded, check the sandbox-shim
# version against node_modules/void/docs/guide/sandboxes.md, and rebuild if it changes.
FROM docker.io/library/node@sha256:7cac8c49096be811e6fd4b965ace0998580f863837b09ad882cc236c461ac48a

RUN apt-get update \
 && apt-get install -y --no-install-recommends git git-lfs ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=docker.io/cloudflare/sandbox@sha256:fc1740c3cba26461f0ab1771287c84018ab2cca43a70ebb823087c85d780aaec /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY scripts/gc-mark.sh /usr/local/bin/gc-mark
RUN chmod +x /usr/local/bin/gc-mark

WORKDIR /workspace
CMD ["sleep", "infinity"]
