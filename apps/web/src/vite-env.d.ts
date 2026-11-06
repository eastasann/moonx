/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Commit SHA for the Sentry release, or `dev` (vite.config.ts). */
  readonly MOONX_RELEASE: string;
}

/** 29 and 30's text: its Markdown as `Prose` blocks, made by markdown.ts as it is built. */
declare module "*.md" {
  const blocks: import("@moonx/ui-web").ProseBlock[];
  export default blocks;
}
