// Select the executable while Vite+ builds its plan. The command itself then
// distinguishes Rust and TypeScript cache entries, even with a filtered task env.
const useRust = process.env.BOARDSESH_TSRS ?? (process.env.GITHUB_ACTIONS === 'true' ? '1' : '0');
export const typescriptCompiler = useRust === '1' ? 'tsrs' : 'tsc';

// Only for plain tsc scripts. typecheck-graph-contract.test.ts checks the
// package scripts so a future build step cannot silently disappear from CI.
export function buildTypeScript(directory: string): string {
  return typescriptCompiler === 'tsrs' ? `tsrs -p packages/${directory}` : `pnpm --dir packages/${directory} run build`;
}

export function checkTypeScript(directory: string): string {
  return typescriptCompiler === 'tsrs'
    ? `tsrs --noEmit -p packages/${directory}`
    : `pnpm --dir packages/${directory} run typecheck`;
}
