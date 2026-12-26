import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';

const require = createRequire(import.meta.url);
const expoRequire = createRequire(require.resolve('@expo/cli/package.json'));
const babel = expoRequire('@babel/core') as {
  transformSync: (source: string, options: Record<string, unknown>) => { code?: string | null } | null;
};

/**
 * Runs a source file the way the app ships it, through React Compiler, which
 * Vitest does not do. For code whose bug only shows compiled: a read that is not
 * subscribed is memoized there and keeps its first answer for good.
 *
 * `path` is relative to the test, which passes its own `import.meta.url` as `from`. `imports`
 * answers every import of the file by its specifier; a missing one throws.
 */
export function compileProductionModule(
  path: string,
  from: string,
  imports: Record<string, unknown>,
): Record<string, unknown> {
  // Joined here and not in the test: Vite rewrites a literal `new URL(…, import.meta.url)` to an asset address.
  const file = new URL(path, from);
  const compiled = babel.transformSync(readFileSync(file, 'utf8'), {
    filename: file.pathname,
    configFile: false,
    babelrc: false,
    plugins: [
      [require('babel-plugin-react-compiler'), { target: '19' }],
      [expoRequire('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
      [expoRequire('@babel/plugin-transform-typescript'), { isTSX: file.pathname.endsWith('.tsx') }],
      expoRequire('@babel/plugin-transform-modules-commonjs'),
    ],
  });
  if (!compiled?.code) {
    throw new Error(`Compiler produced no code for ${file.pathname}`);
  }
  const compiledModule = { exports: {} as Record<string, unknown> };
  compileFunction(compiled.code, ['require', 'module', 'exports'])(
    (specifier: string) => {
      if (!(specifier in imports)) {
        throw new Error(`Unexpected compiled import: ${specifier}`);
      }
      return imports[specifier];
    },
    compiledModule,
    compiledModule.exports,
  );
  return compiledModule.exports;
}
