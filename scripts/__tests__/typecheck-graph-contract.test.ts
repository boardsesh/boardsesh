/// <reference types="node" />

import { execFileSync, spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { setupRustLint } from '../lib/typescript-tasks';

// A plain compiler build already checks every file in its project, including
// tests. Keep that coverage when the CI compiler or a package script changes.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Packages whose `typecheck:X` was replaced by `build:X` in the aggregate, as
 * [vp task suffix, package dir]. The task suffix does NOT track the directory
 * name (`build:shared` builds packages/shared-schema, `build:aurora` builds
 * packages/aurora-sync), so both are spelled out rather than derived.
 */
const BUILD_COVERS_TYPECHECK = [
  ['shared', 'packages/shared-schema'],
  ['db', 'packages/db'],
  ['backend', 'packages/backend'],
  ['aurora', 'packages/aurora-sync'],
  ['kilter', 'packages/kilter-sync'],
  ['location-sync', 'packages/location-sync'],
  ['moonboard-sync', 'packages/moonboard-sync'],
  ['quantum-sync', 'packages/quantum-sync'],
  ['sync-runtime', 'packages/sync-runtime'],
  ['scheduler', 'packages/scheduler'],
] as const;

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, path), 'utf8'));
}

type TaskPlan = Record<string, { dependsOn?: string[]; steps: { program: string; args: string[] }[] }>;

function typecheckPlan(githubActions: boolean, override?: string): TaskPlan {
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_ACTIONS: String(githubActions) };
  env.BOARDSESH_TSRS = override;
  const output = execFileSync('vp', ['run', '--dry-run', '--json', 'typecheck'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: 20_000,
  });
  return (JSON.parse(output) as { plan: TaskPlan }).plan;
}

describe('TypeScript compiler selection', () => {
  it('uses Rust locally and in CI with the same flags and package lifecycle steps', { timeout: 45_000 }, () => {
    const local = typecheckPlan(false);
    const ci = typecheckPlan(true);
    expect(Object.keys(ci).sort()).toEqual(Object.keys(local).sort());
    for (const [name, task] of Object.entries(local)) {
      expect(ci[name].dependsOn, name).toEqual(task.dependsOn);
      if (name === 'typecheck:without-backend') {
        expect(ci[name].steps.map((step) => basename(step.program))).toEqual(['true']);
        continue;
      }
      if (name === 'build:web' || !/^(typecheck|build):/.test(name)) {
        continue;
      }

      const compiler = task.steps.at(-1)!;
      expect(basename(compiler.program), name).toMatch(/^tsrs(?:\.cmd)?$/);
      expect(ci[name].steps, name).toMatchObject(task.steps.map(({ program, args }) => ({ program, args })));

      if (['typecheck:scripts', 'typecheck:video-worker', 'typecheck:auth-proofs'].includes(name)) {
        expect(compiler.args, name).toContain('-p');
        continue;
      }

      const directory = compiler.args.at(-1)!;
      const script = name.startsWith('build:') ? 'build' : 'typecheck';
      const scripts = readJson(`${directory}/package.json`).scripts as Record<string, string>;
      const flags = script === 'build' ? [] : ['--noEmit'];
      expect(scripts[script], name).toBe(['tsrs', ...flags].join(' '));
      expect(compiler.args, name).toEqual([...flags, '-p', directory]);
      expect(scripts[`post${script}`], name).toBeUndefined();
      if (name === 'typecheck:docs') {
        expect(scripts.pretypecheck).toContain('fumadocs-mdx');
        expect(ci[name].steps[0].args).toEqual(['--filter', '@boardsesh/docs', 'run', 'pretypecheck']);
      } else {
        expect(scripts[`pre${script}`], name).toBeUndefined();
      }
    }
  });

  it('keeps the explicit tsc comparison available in root tasks', { timeout: 25_000 }, () => {
    const fallback = typecheckPlan(false, '0');
    for (const name of ['typecheck:mobile', 'build:backend', 'typecheck:scripts', 'typecheck:docs']) {
      expect(basename(fallback[name].steps.at(-1)!.program), name).toMatch(/^tsc(?:\.cmd)?$/);
    }
  });

  it('also covers direct package scripts outside the root graph, including watch mode', () => {
    const manifests = globSync(['packages/*/package.json', 'packages/shared/*/package.json'], { cwd: REPO_ROOT });
    for (const manifest of [...manifests, 'integrations/kilter-links/package.json']) {
      const scripts = readJson(manifest).scripts as Record<string, string> | undefined;
      for (const command of Object.values(scripts ?? {})) {
        expect(command, manifest).not.toMatch(/(^|\s)tsc(\s|$)/);
      }
    }
  });

  it('preserves a custom lint executable even when it is named tsgolint', () => {
    const env = { OXLINT_TSGOLINT_PATH: '/custom/tsgolint' };
    setupRustLint(env);
    expect(env).toEqual({ OXLINT_TSGOLINT_PATH: '/custom/tsgolint' });
  });

  it('launches tsrs-lint through the same vp check used for staged files', { timeout: 25_000 }, () => {
    // Only the Rust launcher reads TSRS_BINARY. A missing binary makes an
    // accidental fallback to Vite+'s bundled Go checker observable.
    const env: NodeJS.ProcessEnv = { ...process.env, TSRS_BINARY: resolve(REPO_ROOT, 'missing-tsrs-test-binary') };
    delete env.BOARDSESH_TSRS;
    delete env.OXLINT_TSGOLINT_PATH;
    delete env.GITHUB_ACTIONS;
    const result = spawnSync('vp', ['check', '--no-fmt', 'scripts/lib/typescript-tasks.ts'], {
      cwd: REPO_ROOT,
      env,
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain(env.TSRS_BINARY);
  });
});

describe('build tasks covering the typecheck aggregate', () => {
  it.each(BUILD_COVERS_TYPECHECK)('%s builds and checks the same project', (_name, packageDir) => {
    const scripts = readJson(`${packageDir}/package.json`).scripts as Record<string, string>;
    expect(scripts.build).toBe('tsrs');
    expect(scripts.typecheck).toBe('tsrs --noEmit');
  });

  it.each(BUILD_COVERS_TYPECHECK)('%s has no tsconfig.build.json narrowing what build sees', (_name, packageDir) => {
    // A separate build tsconfig is the other way the premise breaks: build would
    // compile a narrower file set (typically src minus tests) than typecheck did.
    let exists = true;
    try {
      readFileSync(resolve(REPO_ROOT, `${packageDir}/tsconfig.build.json`), 'utf8');
    } catch {
      exists = false;
    }
    expect(exists, `${packageDir} gained a tsconfig.build.json — restore typecheck:${_name} in vite.config.ts`).toBe(
      false,
    );
  });

  it('keeps every one of those build:X entries in the typecheck aggregate', () => {
    const config = readFileSync(resolve(REPO_ROOT, 'vite.config.ts'), 'utf8');
    const everything = config.match(/^ {6}typecheck: \{\n[\s\S]*?^ {6}\},$/m)?.[0];
    const withoutBackend = config.match(/^ {6}'typecheck:without-backend': \{\n[\s\S]*?^ {6}\},$/m)?.[0];
    expect(everything, 'vite.config.ts must define a `typecheck` aggregate task').toContain(
      "'typecheck:without-backend'",
    );
    expect(withoutBackend, 'vite.config.ts must define `typecheck:without-backend`').toBeTruthy();
    const aggregate = `${everything}\n${withoutBackend}`;

    // Spelled out rather than left to arrive transitively, so an unrelated edit
    // to someone else's dependsOn cannot quietly drop one out of the graph.
    // Either spelling is acceptable: `build:X` is today's dedup, `typecheck:X`
    // is the correct restoration if a package ever breaks the compiler premise above.
    for (const [task, packageDir] of BUILD_COVERS_TYPECHECK) {
      expect(aggregate, `${packageDir} must reach the typecheck aggregate`).toMatch(
        new RegExp(`'(build|typecheck):${task}'`),
      );
    }
  });
});

describe('CI splits the typecheck aggregate so the backend build never overlaps next build (#9436)', () => {
  const config = readFileSync(resolve(REPO_ROOT, 'vite.config.ts'), 'utf8');
  const taskSource = (name: string) =>
    config.match(new RegExp(`^ {6}'?${name}'?: \\{\\n[\\s\\S]*?^ {6}\\},$`, 'm'))?.[0] ?? '';

  it('covers with build:backend everything the second half leaves out', () => {
    // CI never runs `typecheck` itself, so a task added only there is unchecked.
    const names = [...taskSource('typecheck').matchAll(/'((?:build|typecheck):[^']+)'/g)].map((match) => match[1]);
    expect(names.sort()).toEqual(['build:aurora', 'build:backend', 'build:kilter', 'typecheck:without-backend']);
    expect(taskSource('build:backend')).toContain("'build:kilter'");
    expect(taskSource('build:backend')).toContain("'build:aurora'");
  });

  it('keeps the backend out of the second half', () => {
    expect(taskSource('typecheck:without-backend')).toContain("'typecheck:web'");
    expect(taskSource('typecheck:without-backend')).not.toMatch(/'(build|typecheck):backend'/);
  });
});

describe('typecheck scheduling for generated shared-schema consumers', () => {
  it('waits for codegen before create-climb-react reads generated schema types', () => {
    const config = readFileSync(resolve(REPO_ROOT, 'vite.config.ts'), 'utf8');
    const task = config.match(/^ {6}'typecheck:create-climb-react': \{\n[\s\S]*?^ {6}\},$/m)?.[0];
    expect(task, 'vite.config.ts must define the create-climb-react typecheck task').toBeTruthy();
    // Its imports follow shared-schema source to generated types.ts. Running
    // alongside codegen's formatter can expose a partially rewritten file to
    // TypeScript, so aggregate sibling order alone cannot make this safe.
    expect(task, 'create-climb-react typecheck must wait for generated schema writes').toMatch(
      /dependsOn:\s*\[[^\]]*['"]codegen['"]/,
    );
  });
});
