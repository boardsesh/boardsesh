import { checkTypeScript, typescriptCompiler } from './typescript-tasks';

// Typecheck tasks for the docs site (docs.boardsesh.com, docs/operations/docs-site.md)
// and the shared packages it renders. `build:docs` stays in vite.config.ts,
// where scripts/production-deploy-changes.mjs watches it for docs deploys. The
// aggregate `typecheck` task in vite.config.ts lists these tasks by name.
export const docsTypecheckTasks = {
  'typecheck:docs': {
    command:
      typescriptCompiler === 'tsrs'
        ? 'pnpm --filter @boardsesh/docs run pretypecheck && tsrs --noEmit -p packages/docs'
        : 'pnpm --filter @boardsesh/docs run typecheck',
    cache: false,
  },
  'typecheck:store-links': {
    command: checkTypeScript('shared/store-links'),
  },
  'typecheck:developer-docs': {
    command: checkTypeScript('shared/developer-docs'),
  },
  'typecheck:web-api-docs': {
    command: checkTypeScript('shared/web-api-docs'),
  },
  'typecheck:docs-links': {
    command: checkTypeScript('shared/docs-links'),
  },
};
