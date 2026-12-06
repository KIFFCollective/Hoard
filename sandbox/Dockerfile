# The image of the weekly garbage collection run (B9, FINDINGS R8): git and git-lfs, plus
# the helper Void's sandbox needs. Built with Docker once per change and pushed to the
# account's Cloudflare registry; void.config.ts points at the digest it prints, so a normal
# `pnpm run deploy` builds nothing. See README, "Garbage collection".
#
# The base image tag matches the Node version in Void's sandbox guide, and the helper
# comes from the SDK image matching Void's installed Sandbox SDK. When Void is upgraded,
# check both against node_modules/void/docs/guide/sandboxes.md and rebuild.
FROM node:26.12.1-trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends git git-lfs ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY scripts/gc-mark.sh /usr/local/bin/gc-mark
RUN chmod +x /usr/local/bin/gc-mark

WORKDIR /workspace
CMD ["sleep", "infinity"]
