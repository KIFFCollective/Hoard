// Builds service settings from the Worker's environment (env.ts), so routes stay thin.

import { env } from "void/env";
import type { LfsSettings } from "./services/lfs.ts";

export function lfsSettings(): LfsSettings {
  return {
    accountId: env.ACCOUNT_ID,
    r2: {
      accountId: env.ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_LFS_BUCKET,
    },
  };
}
