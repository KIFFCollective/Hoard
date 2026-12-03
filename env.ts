import { defineEnv, string } from "void/env";

// Server values. Local values go in .env. The maintainer's production values live in
// Infisical prod:/hoard and reach the Worker through `pnpm run deploy`; a self-hosted copy
// sets them with `void secret put <NAME>` (README). Only keys declared here reach the
// Worker, so the client-side ARTIFACTS_TOKEN in .env stays out of it.
export default defineEnv({
  // Cloudflare account ID. Builds the Artifacts host
  // (https://<ACCOUNT_ID>.artifacts.cloudflare.net) and the R2 S3 API host
  // (https://<ACCOUNT_ID>.r2.cloudflarestorage.com).
  ACCOUNT_ID: string(),

  // R2 bucket that holds LFS objects, and an R2 API key pair (S3 credentials) with
  // Object Read and Write on that bucket only. Used to sign presigned URLs.
  R2_LFS_BUCKET: string(),
  R2_ACCESS_KEY: string(),
  R2_SECRET_ACCESS_KEY: string(),

  // Cloudflare API token with Artifacts Edit on this account only. Used by the admin
  // routes to create, fork and delete repos and to mint and revoke tokens through the
  // Artifacts REST API (SPEC D9: the Workers binding cannot be deployed through Void yet).
  ARTIFACTS_API_TOKEN: string(),

  // Shared secret for the /admin/ routes, sent as `Authorization: Bearer <ADMIN_TOKEN>`.
  // At least 32 characters; generate it with `openssl rand -hex 32` (SPEC D6).
  ADMIN_TOKEN: string(),
});
