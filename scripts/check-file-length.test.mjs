import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('./check-file-length.mjs', import.meta.url));
const lines = (count) => '// source\n'.repeat(count);

function repository(context, checkerPath = checker) {
  const cwd = mkdtempSync(join(tmpdir(), 'boardsesh-file-length-'));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Keep the caller's index, hooks and Actions summary out of the fixture.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT(HUB)?_/.test(key)));
  const options = { cwd, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options);
  git('init', '--quiet');
  git('config', 'core.hooksPath', '.disabled-hooks');
  git('config', 'core.autocrlf', 'false');
  git('config', 'user.name', 'File length test');
  git('config', 'user.email', 'test@example.com');

  function write(path, contents) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }

  function commit() {
    git('add', '-A');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'Fixture');
    return git('rev-parse', 'HEAD').trim();
  }

  function check(expectedSuccess, ...args) {
    const result = spawnSync(process.execPath, [checkerPath, ...args], options);
    const output = result.stdout + result.stderr;
    assert.notEqual(result.status, null, result.error?.message ?? output);
    assert.equal(result.status === 0, expectedSuccess, output);
    return output;
  }

  function actions() {
    env.GITHUB_ACTIONS = 'true';
    env.GITHUB_STEP_SUMMARY = join(cwd, 'summary.md');
    return () => readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  }

  return { git, write, commit, check, actions };
}

void test('initial commit counts blank lines, comments and an unterminated last line with CRLF', (context) => {
  const { git, write, check } = repository(context);
  const boundary = '// comment\r\n\r\n'.repeat(250);
  write('valid.ts', boundary);
  git('add', '-A');
  check(true);
  write('too big.test.tsx', boundary + 'export {};');
  git('add', '-A');
  const output = check(false, '--staged');
  assert.match(output, /error/i);
  assert.match(output, /too big\.test\.tsx/);
  assert.match(output, /501/);
});

void test('reads only the index even when unstaged changes reverse the outcome', (context) => {
  const { git, write, commit, check } = repository(context);
  write('partial.ts', lines(480));
  commit();
  write('partial.ts', lines(510));
  git('add', '-A');
  write('partial.ts', lines(500));
  assert.match(check(false), /510/);
  git('add', '-A');
  write('partial.ts', lines(510));
  check(true);
});

void test('warns only on touched debt, lowers the ceiling each commit and stops at 500', (context) => {
  const { git, write, commit, check } = repository(context);
  write('legacy.swift', lines(900));
  write('untouched.swift', lines(750));
  commit();
  write('legacy.swift', lines(899) + '// edit\n');
  git('add', '-A');
  const output = check(true);
  assert.match(output, /warning/i);
  assert.match(output, /legacy\.swift/);
  assert.doesNotMatch(output, /untouched\.swift/);
  write('legacy.swift', lines(700));
  git('add', '-A');
  assert.match(check(true), /warning/i);
  commit();
  write('legacy.swift', lines(701));
  git('add', '-A');
  assert.match(check(false), /700/);
  write('legacy.swift', lines(480));
  git('add', '-A');
  assert.doesNotMatch(check(true), /warning/i);
  commit();
  write('legacy.swift', lines(500));
  git('add', '-A');
  check(true);
});

void test('renames retain the old ceiling, copies start at 500 and deletions disappear', (context) => {
  const { git, write, commit, check } = repository(context);
  write('old.py', lines(581));
  commit();
  git('mv', 'old.py', 'new.py');
  assert.match(check(true), /warning/i);
  commit();
  write('copy.py', lines(581));
  git('add', '-A');
  assert.match(check(false), /copy\.py/);
  git('rm', '--quiet', '--force', 'new.py', 'copy.py');
  assert.doesNotMatch(check(true), /warning/i);
});

void test('handles tabs, newlines, Unicode and leading dashes without splitting paths', (context) => {
  const { git, write, check } = repository(context);
  write('-é\todd\nname.ts', lines(501));
  git('add', '-A');
  assert.match(check(false), /name\.ts/);
});

void test('excludes generated and vendored output while checking controller firmware', (context) => {
  const { git, write, check } = repository(context);
  for (const path of [
    'packages/shared-schema/src/generated/types.ts',
    'packages/db/drizzle/1234_example.sql',
    'packages/web/board-controller/static/assets/index.js',
    'packages/board-renderer/wasm/pkg/board_renderer_wasm.js',
    'packages/board-controller/esp32/src/config/led_placement_map.h',
    'packages/shared/offline-sync/src/db/migrations.ts',
    'packages/db/docker/legacy-aurora-schema-stub.sql',
    'docs/example.md',
    'locales/en-US/common.json',
  ]) {
    write(path, lines(540));
  }
  git('add', '-A');
  check(true);
  write('embedded/projects/board-controller/src/control.cpp', lines(540));
  git('add', '-A');
  write('.vite-hooks/pre-commit', lines(501));
  git('add', '-A');
  const output = check(false);
  assert.match(output, /control\.cpp/);
  assert.match(output, /pre-commit/);
});

void test('compares the full committed range, ignores the index and fails closed on missing refs', (context) => {
  const { git, write, commit, check } = repository(context);
  write('base.kt', lines(600));
  const base = commit();
  write('added.kt', lines(601));
  commit();
  write('base.kt', lines(580));
  commit();
  write('added.kt', lines(450));
  git('add', '-A');
  assert.match(check(false, '--base', base), /added\.kt/);
  assert.match(check(true, '--base', 'HEAD^'), /warning/i);
  assert.match(check(false, '--base', 'missing-ref'), /missing-ref/);
});

void test('report lists committed offenders largest first without failing', (context) => {
  const { write, commit, check } = repository(context);
  write('a.ts', lines(510));
  write('b.ts', lines(700));
  write('small.ts', lines(500));
  commit();
  const output = check(true, '--report');
  assert.match(output, /b\.ts[\s\S]*a\.ts/);
  assert.doesNotMatch(output, /small\.ts/);
});

void test('a rename from outside the policy cannot inherit an exemption', (context) => {
  const { git, write, commit, check } = repository(context);
  write('guide.md', lines(600));
  commit();
  git('mv', 'guide.md', 'source.ts');
  assert.match(check(false, '--', '--staged'), /source\.ts/);
});

void test('Actions annotates each path and summarizes failures and warnings together', (context) => {
  const { write, commit, check, actions } = repository(context);
  write('legacy.ts', lines(650));
  const base = commit();
  write('legacy.ts', lines(600));
  write('a,b%2C.ts', lines(501));
  commit();
  const summary = actions();
  const output = check(false, '--base', base);
  assert.match(output, /::error file=a%2Cb%252C.ts::/);
  assert.match(output, /::warning file=legacy.ts::/);
  assert.match(summary(), /2 checked, 1 blocked, 1 warning/);
});

void test('reviewed growth requires the same path and both exact blobs', (context) => {
  const fixtureChecker = 'fixture/check.mjs';
  const { git, write, commit, check } = repository(context, fixtureChecker);
  write(fixtureChecker, readFileSync(checker));
  const filename = 'reviewed.ts';
  write(filename, lines(501));
  commit();
  const before = git('rev-parse', 'HEAD:' + filename).trim();
  write(filename, lines(503));
  git('add', filename);
  const after = git('rev-parse', ':' + filename).trim();

  write('fixture/7917-reviewed-8519.txt', JSON.stringify([filename, before, after]));
  check(true);
  write('fixture/7917-reviewed-8519.txt', JSON.stringify(['other.ts', before, after]));
  check(false);
  write('fixture/7917-reviewed-8519.txt', JSON.stringify([filename, before, after]));
  write(filename, lines(504));
  git('add', filename);
  check(false);
  write(filename, lines(502));
  commit();
  write(filename, lines(503));
  git('add', filename);
  check(false);
});
