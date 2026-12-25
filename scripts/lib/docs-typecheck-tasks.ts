// Typecheck tasks for the docs site (docs.boardsesh.com, docs/operations/docs-site.md)
// and the shared packages it renders. `build:docs` stays in vite.config.ts,
// where scripts/production-deploy-changes.mjs watches it for docs deploys. The
// aggregate `typecheck` task in vite.config.ts lists these tasks by name.
export const docsTypecheckTasks = {
  'typecheck:docs': {
    command: 'pnpm --filter @boardsesh/docs run typecheck',
    cache: false,
  },
  'typecheck:store-links': {
    command: 'pnpm --filter @boardsesh/store-links run typecheck',
  },
  'typecheck:developer-docs': {
    command: 'pnpm --filter @boardsesh/developer-docs run typecheck',
  },
  'typecheck:web-api-docs': {
    command: 'pnpm --filter @boardsesh/web-api-docs run typecheck',
  },
  'typecheck:docs-links': {
    command: 'pnpm --filter @boardsesh/docs-links run typecheck',
  },
};
