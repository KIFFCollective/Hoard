import { defineHandler } from "void";
import type { InferProps } from "void";
import { parseLocation } from "../../../../client/format.ts";

export type Props = InferProps<typeof loader>;

// The page reads Artifacts through /api/artifacts from the browser, so the server only
// hands over what the address says. ADMIN_TOKEN is checked in middleware/01.browse-gate.ts.
export const ssr = false;

export const loader = defineHandler((c) => ({
  namespace: c.req.param("namespace") ?? "",
  repo: c.req.param("repo") ?? "",
  location: parseLocation(new URL(c.req.url).searchParams),
}));
