import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";

export default defineConfig({
  // No Svelte plugin: hoard has no pages (docs/SPEC.md section 4).
  plugins: [voidPlugin()],
  // Leave legal text and generated files exactly as they are.
  fmt: {
    ignorePatterns: ["LICENSE.md", "AGENTS.md", "dist/**"],
  },
  // `vp check` type-checks .ts files only when both options are on (Vite+ docs).
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
