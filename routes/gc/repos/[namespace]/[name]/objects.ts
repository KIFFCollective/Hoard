import { defineHandler } from "void";
import { handleListObjects } from "../../../../../server/services/gc.ts";
import { gcSettings } from "../../../../../server/settings.ts";

// GET /gc/repos/<namespace>/<name>/objects?start_after=<oid>: a page of the repo's objects.
export const GET = defineHandler((c) =>
  handleListObjects(
    c.req.raw,
    gcSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);
