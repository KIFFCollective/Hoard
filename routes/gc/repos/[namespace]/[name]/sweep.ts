import { defineHandler } from "void";
import { handleSweep } from "../../../../../server/services/gc.ts";
import { gcSettings } from "../../../../../server/settings.ts";

// POST /gc/repos/<namespace>/<name>/sweep { referenced: [oid...] }: move unreferenced objects older than the grace period to .trash/.
export const POST = defineHandler((c) =>
  handleSweep(
    c.req.raw,
    gcSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
    "sweep",
  ),
);
