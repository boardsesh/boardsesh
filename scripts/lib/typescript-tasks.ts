/// <reference types="node" />

import { fileURLToPath } from 'node:url';

// Select the executable while Vite+ builds its plan. The command itself then
// distinguishes Rust and TypeScript cache entries, even with a filtered task env.
export const typescriptCompiler = process.env.BOARDSESH_TSRS === '0' ? 'tsc' : 'tsrs';

// Vite+ supplies the lint executable before Oxlint loads the root config.
// Replace its bundled tsgolint for vp check, vp lint and staged files. Leave
// other tools and explicit backend paths (including CI's) alone.
export function setupRustLint(env: Partial<NodeJS.ProcessEnv> = process.env): void {
  const backend = env.OXLINT_TSGOLINT_PATH?.replaceAll('\\', '/');
  const bundled =
    backend?.endsWith('/node_modules/oxlint-tsgolint/bin/tsgolint.js') ||
    backend?.endsWith('/node_modules/.bin/tsgolint.cmd') ||
    backend?.endsWith('/node_modules/.bin/tsgolint.exe');
  if (typescriptCompiler !== 'tsrs' || !bundled) {
    return;
  }
  const executable = process.platform === 'win32' ? 'tsrs-lint.cmd' : 'tsrs-lint';
  env.OXLINT_TSGOLINT_PATH = fileURLToPath(new URL(`../../node_modules/.bin/${executable}`, import.meta.url));
  env.TSRS_FAST = '0';
}

// Only for plain compiler scripts. typecheck-graph-contract.test.ts checks the
// package scripts so a future build step cannot silently disappear from CI.
export function buildTypeScript(directory: string): string {
  return `${typescriptCompiler} -p packages/${directory}`;
}

export function checkTypeScript(directory: string): string {
  return `${typescriptCompiler} --noEmit -p packages/${directory}`;
}
