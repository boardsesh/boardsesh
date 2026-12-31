/// <reference types="node" />

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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

function typecheckPlan(githubActions: boolean): TaskPlan {
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_ACTIONS: String(githubActions) };
  delete env.BOARDSESH_TSRS;
  const output = execFileSync('vp', ['run', '--dry-run', '--json', 'typecheck'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: 20_000,
  });
  return (JSON.parse(output) as { plan: TaskPlan }).plan;
}

describe('CI compiler selection', () => {
  it('preserves the local task graph, flags and package lifecycle steps', { timeout: 45_000 }, () => {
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

      const [first] = task.steps;
      const compiler = ci[name].steps.at(-1)!;
      expect(basename(compiler.program), name).toMatch(/^tsrs(?:\.cmd)?$/);
      if (basename(first.program).match(/^tsc(?:\.cmd)?$/)) {
        expect(compiler.args, name).toEqual(first.args);
        continue;
      }

      const isDocs = name === 'typecheck:docs';
      const directory = isDocs ? 'packages/docs' : first.args[1];
      const script = name.startsWith('build:') ? 'build' : 'typecheck';
      const scripts = readJson(`${directory}/package.json`).scripts as Record<string, string>;
      const flags = script === 'build' ? [] : ['--noEmit'];
      expect(scripts[script], name).toBe(['tsc', ...flags].join(' '));
      expect(compiler.args, name).toEqual([...flags, '-p', directory]);
      expect(scripts[`post${script}`], name).toBeUndefined();
      if (isDocs) {
        expect(scripts.pretypecheck).toContain('fumadocs-mdx');
        expect(ci[name].steps[0].args).toEqual(['--filter', '@boardsesh/docs', 'run', 'pretypecheck']);
      } else {
        expect(scripts[`pre${script}`], name).toBeUndefined();
      }
    }
  });
});

describe('build tasks covering the typecheck aggregate', () => {
  it.each(BUILD_COVERS_TYPECHECK)('%s builds and checks the same project', (_name, packageDir) => {
    const scripts = readJson(`${packageDir}/package.json`).scripts as Record<string, string>;
    expect(scripts.build).toBe('tsc');
    expect(scripts.typecheck).toBe('tsc --noEmit');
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
    // is the correct restoration if a package ever breaks the tsc premise above.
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
