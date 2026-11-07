import { defineHandler } from "void";
import { env } from "void/env";
import { proxyGitRequest } from "../../server/services/git-proxy.ts";

// GET /git/<namespace>/<repo>.git/info/refs and POST .../git-upload-pack or
// .../git-receive-pack: streamed passthrough to Artifacts (docs/SPEC.md section 3).
export const GET = defineHandler((c) => proxyGitRequest(c.req.raw, env.ACCOUNT_ID));
export const POST = defineHandler((c) => proxyGitRequest(c.req.raw, env.ACCOUNT_ID));
