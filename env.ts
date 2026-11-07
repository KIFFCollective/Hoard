import { defineEnv, string } from "void/env";

// Server values. Set production values with `void secret put <NAME>`; local values go in
// .env. Only keys declared here reach the Worker, so the client-side ARTIFACTS_TOKEN in
// .env stays out of it.
export default defineEnv({
  // Cloudflare account ID. The passthrough builds the Artifacts host from it:
  // https://<ACCOUNT_ID>.artifacts.cloudflare.net
  ACCOUNT_ID: string(),
});
