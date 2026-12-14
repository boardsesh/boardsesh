import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replayWithoutDocumentation } from './mobile-ota-backport-replay';

const directories: string[] = [];
function fixture() {
  const scratch = resolve('.boardsesh/backport-replay-tests');
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, 'case-'));
  directories.push(cwd);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (path: string, contents: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
  };
  const commit = () => {
    git('add', '.');
    git('commit', '-m', 'Reviewed fix');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Backport test');
  git('config', 'user.email', 'backport@example.com');
  git('config', 'core.hooksPath', '.git/hooks');
  write('src/analytics.ts', 'before\n');
  write('docs/guide.md', 'before\n');
  write('docs/runtime.ts', 'before\n');
  write('README.md', 'before\n');
  const baseline = commit();
  return { cwd, git, write, commit, baseline, read: (path: string) => readFileSync(join(cwd, path), 'utf8') };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('documentation-omitting OTA backport', () => {
  it('keeps code and non-doc Markdown while ignoring renamed/deleted repository Markdown', () => {
    const { cwd, git, write, commit, baseline, read } = fixture();
    write('src/analytics.ts', 'sampled\n');
    write('docs/guide.md', 'new layout\n');
    write('docs/analytics/sampling.md', 'new guide\n');
    write('docs/runtime.ts', 'changed code\n');
    write('README.md', 'changed root readme\n');
    const fix = commit();
    git('checkout', '-b', 'old-release', baseline);
    git('mv', 'docs/guide.md', 'old-guide.md');
    commit();

    replayWithoutDocumentation([fix], cwd);

    expect(read('src/analytics.ts')).toBe('sampled\n');
    expect(read('docs/runtime.ts')).toBe('changed code\n');
    expect(read('README.md')).toBe('changed root readme\n');
    expect(git('ls-files', 'docs/**/*.md')).toBe('');
    expect(read('old-guide.md')).toBe('before\n');
    expect(git('log', '-1', '--format=%B')).toContain(`cherry picked from commit ${fix}`);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('refuses code conflicts without creating a successful commit', () => {
    const { cwd, git, write, commit, baseline } = fixture();
    write('src/analytics.ts', 'feature change\n');
    const fix = commit();
    git('checkout', '-b', 'old-release', baseline);
    write('src/analytics.ts', 'release change\n');
    const release = commit();

    expect(() => replayWithoutDocumentation([fix], cwd)).toThrow('refusing to resolve non-documentation conflicts');
    expect(git('rev-parse', 'HEAD')).toBe(release);
    expect(git('ls-files', '--unmerged')).toContain('src/analytics.ts');
  });

  it('preserves a binary addition and a move from documentation into code', () => {
    const { cwd, git, commit, baseline, read } = fixture();
    git('mv', 'docs/guide.md', 'src/release-notes.txt');
    const binary = Buffer.from([0, 255, 0, 128, 1]);
    writeFileSync(join(cwd, 'src/sample.bin'), binary);
    const fix = commit();
    git('checkout', '-b', 'old-release', baseline);

    replayWithoutDocumentation([fix], cwd);

    expect(readFileSync(join(cwd, 'src/sample.bin'))).toEqual(binary);
    expect(read('src/release-notes.txt')).toBe('before\n');
    expect(read('docs/guide.md')).toBe('before\n');
    expect(git('status', '--porcelain')).toBe('');
  });

  it('keeps omission opt-in and executes the trusted snapshotted helper', () => {
    const workflow = readFileSync(resolve(import.meta.dirname, '../.github/workflows/mobile-ota-backport.yml'), 'utf8');
    expect(workflow).toMatch(/omit_docs:[\s\S]*?type: boolean\n\s+default: false/);
    expect(workflow).toMatch(/for source_path[\s\S]*?scripts\/mobile-ota-backport-replay\.ts/);
    expect(workflow).toContain(
      'node --experimental-strip-types "$RUNNER_TEMP/ota-publish-tooling/scripts/mobile-ota-backport-replay.ts"',
    );
    expect(workflow).toContain('else\n            git cherry-pick "${commits[@]}"');
  });

  it('skips documentation-only commits and rejects abbreviated identities', () => {
    const { cwd, git, write, commit, baseline } = fixture();
    write('docs/guide.md', 'documentation only\n');
    const fix = commit();
    git('checkout', '-b', 'old-release', baseline);
    replayWithoutDocumentation([fix], cwd);
    expect(git('rev-parse', 'HEAD')).toBe(baseline);
    expect(() => replayWithoutDocumentation([fix.slice(0, 12)], cwd)).toThrow('full reviewed commit SHAs');
  });
});
