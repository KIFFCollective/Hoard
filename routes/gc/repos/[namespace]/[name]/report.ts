import { defineHandler } from "void";
import { handleSweep } from "../../../../../server/services/gc.ts";
import { gcSettings } from "../../../../../server/settings.ts";

// POST /gc/repos/<namespace>/<name>/report { referenced: [oid...] }: list what a sweep would move; changes nothing.
export const POST = defineHandler((c) =>
  handleSweep(
    c.req.raw,
    gcSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
    "report",
  ),
);
