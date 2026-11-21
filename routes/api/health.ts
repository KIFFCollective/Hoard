import { defineHandler } from "void";

// GET /api/health: answers when the Worker is up. Read-only, no secrets.
export const GET = defineHandler((c) => {
  return c.json({ ok: true });
});
