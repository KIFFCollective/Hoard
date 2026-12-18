// The one Vite build flag the browser code reads. Declared here because hoard does not
// depend on `vite/client` types (Vite is replaced by Vite+ through a pnpm override).
interface ImportMeta {
  readonly env: { readonly DEV: boolean };
}
