import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";

export default defineConfig({
  // No Svelte plugin: hoard has no pages (docs/SPEC.md section 4).
  plugins: [voidPlugin()],
  // Leave legal text, generated files and the files pancakes manages exactly as they are.
  fmt: {
    ignorePatterns: [
      "LICENSE.md",
      "AGENTS.md",
      "docs/TECH_STACK.md",
      ".agents/**",
      ".claude/**",
      "dist/**",
      "db/migrations/**",
    ],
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
