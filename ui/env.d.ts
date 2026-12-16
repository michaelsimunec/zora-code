// esbuild bundles the stylesheet the entry imports; TypeScript only needs to know the module exists.
declare module "*.css";

/** True only in `pnpm build:ui` (dev) bundles. */
declare const __DEV__: boolean;
