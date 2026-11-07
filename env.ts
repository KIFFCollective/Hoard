import { defineEnv } from "void/env";

// Server values. Set production values with `void secret put <NAME>`; local values go in
// .env. Nothing is declared yet: the R3 passthrough adds the Artifacts account ID, and R4
// adds the R2 API key pair (docs/roadmap/v1.md).
export default defineEnv({});
