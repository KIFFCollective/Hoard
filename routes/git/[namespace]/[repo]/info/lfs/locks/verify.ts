import { defineHandler } from "void";
import { handleLocksVerify } from "../../../../../../../server/services/lfs.ts";
import { lfsSettings } from "../../../../../../../server/settings.ts";

// POST /git/<namespace>/<repo>.git/info/lfs/locks/verify: answers "no locks" so git-lfs
// does not warn on every push (hoard has no locking, SPEC 2).
export const POST = defineHandler((c) => handleLocksVerify(c.req.raw, lfsSettings()));
