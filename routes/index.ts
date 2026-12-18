import { defineHandler } from "void";
import { landingPage } from "../server/services/landing";

// GET /: the public landing page. Static, read-only, no secrets.
export const GET = defineHandler(() => landingPage());
