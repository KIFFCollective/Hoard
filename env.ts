import { defineEnv, string } from "void/env";

// Server values. Set production values with `void secret put <NAME>`; local values go in
// .env. Only keys declared here reach the Worker, so the client-side ARTIFACTS_TOKEN in
// .env stays out of it.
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
});
