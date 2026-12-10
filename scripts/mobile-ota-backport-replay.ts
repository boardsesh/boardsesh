import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Replay reviewed code without repository Markdown whose layout changed on old releases. */
export function replayWithoutDocumentation(commits: string[], cwd = process.cwd()): void {
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });

  if (commits.length === 0 || commits.some((commit) => !/^[0-9a-f]{40}$/.test(commit))) {
    throw new Error('Expected full reviewed commit SHAs.');
  }
  if (git(['status', '--porcelain']).trim()) {
    throw new Error('Backport replay requires a clean checkout.');
  }

  for (const commit of commits) {
    const parents = git(['rev-list', '--parents', '-n', '1', commit]).trim().split(' ');
    if (parents.length !== 2) {
      throw new Error(`Refusing a root or merge commit: ${commit}`);
    }
    // Disable rename detection so a move across the boundary still applies the
    // complete non-documentation side. No code/config extension is omitted.
    const patch = git([
      'diff',
      '--binary',
      '--full-index',
      '--no-renames',
      `${commit}^`,
      commit,
      '--',
      '.',
      ':(exclude,glob)docs/**/*.md',
    ]);
    if (!patch.trim()) {
      console.log(`[backport] ${commit}: repository Markdown only; no code to replay.`);
      continue;
    }
    try {
      git(['apply', '--3way', '--index', '-'], patch);
    } catch (error) {
      throw new Error(`Code replay failed for ${commit}; refusing to resolve non-documentation conflicts.`, {
        cause: error,
      });
    }
    if (git(['ls-files', '--unmerged']).trim()) {
      throw new Error(`Unresolved code conflict in ${commit}.`);
    }
    const message = git(['show', '-s', '--format=%B', commit]).trimEnd();
    const author = git(['show', '-s', '--format=%an <%ae>', commit]).trim();
    const date = git(['show', '-s', '--format=%aI', commit]).trim();
    git(
      ['commit', `--author=${author}`, `--date=${date}`, '--file=-'],
      `${message}\n\n(cherry picked from commit ${commit}; omitted docs/**/*.md)\n`,
    );
    console.log(`[backport] Replayed ${commit}, omitting only docs/**/*.md.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    replayWithoutDocumentation(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
