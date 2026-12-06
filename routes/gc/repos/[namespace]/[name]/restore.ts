import { defineHandler } from "void";
import { handleRestore } from "../../../../../server/services/gc.ts";
import { gcSettings } from "../../../../../server/settings.ts";

// POST /gc/repos/<namespace>/<name>/restore { oids: [oid...] }: copy objects back from .trash/.
export const POST = defineHandler((c) =>
  handleRestore(c.req.raw, gcSettings(), c.req.param("namespace") ?? "", c.req.param("name") ?? ""),
);
