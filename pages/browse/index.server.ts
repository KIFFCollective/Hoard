import { defineHandler } from "void";
import type { InferProps } from "void";

export type Props = InferProps<typeof loader>;

// Client-only, like the repo page: the browser reads Artifacts through /api/artifacts.
export const ssr = false;

export const loader = defineHandler((c) => ({
  namespace: new URL(c.req.url).searchParams.get("namespace") ?? "",
}));
