import { defineHandler } from "void";

// GET /api/health: answers when the Worker is up. Read-only, no secrets.
export const GET = defineHandler((c) => {
  // TECH_STACK asks each project to verify Temporal support in its runtime.
  const temporal =
    typeof (globalThis as { Temporal?: unknown }).Temporal === "undefined" ? "missing" : "ok";
  return c.json({ ok: true, checks: { temporal } });
});
