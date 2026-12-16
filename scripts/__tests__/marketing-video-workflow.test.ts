import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../lib/marketing-video/scaffold';
import { readProjects } from '../lib/marketing-video/inputs';

const github = vi.hoisted(() => vi.fn());
const fakeGit = vi.hoisted(() => ({ root: '' }));
vi.mock('node:child_process', async (original) => {
  const commands = await original<typeof import('node:child_process')>();
  return {
    ...commands,
    execFileSync(command: string, args: string[], options: object) {
      if (command === 'gh') {
        return JSON.stringify(github(...args));
      }
      if (command === 'git' && fakeGit.root) {
        return commands.execFileSync('git', ['-C', fakeGit.root, ...args], options);
      }
      return commands.execFileSync(command, args, options);
    },
  };
});

const repository = 'example/boardsesh';
const head = 'a'.repeat(40);
const pr = {
  number: 42,
  state: 'open',
  merged: false,
  merge_commit_sha: null,
  changed_files: 1,
  head: { sha: head, ref: 'feature', repo: { full_name: repository } },
  base: { ref: 'main', repo: { full_name: repository } },
};
const capture = {
  path: '.github/workflows/marketing-video-capture.yml',
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  repository: pr.base.repo,
  head_repository: pr.head.repo,
  head_sha: head,
  head_branch: pr.head.ref,
};
const status = {
  context: 'marketing-video/42',
  creator: { login: 'github-actions[bot]' },
  description: 'verified',
  state: 'success',
};

beforeEach(() => {
  vi.stubEnv('GITHUB_REPOSITORY', repository);
});
afterEach(() => {
  vi.unstubAllEnvs();
  github.mockReset();
  if (fakeGit.root) {
    rmSync(fakeGit.root, { recursive: true, force: true });
    fakeGit.root = '';
  }
});

describe('marketing video workflow', () => {
  it('matches only a completed capture of the current PR and identifies forks', async () => {
    const { inspectRun } = await import('../lib/marketing-video/github');
    const fork = { full_name: 'contributor/fork' };
    const forkPr = { ...pr, head: { ...pr.head, repo: fork } };
    github
      .mockReturnValueOnce({ ...capture, head_repository: fork })
      .mockReturnValueOnce([forkPr])
      .mockReturnValueOnce(forkPr);
    expect(inspectRun(15)).toEqual({ pr: forkPr, fork: true, success: true });
    expect(github.mock.calls[0][1]).toBe('repos/example/boardsesh/actions/runs/15');
    github
      .mockReturnValueOnce(capture)
      .mockReturnValueOnce([pr])
      .mockReturnValueOnce({ ...pr, head: { ...pr.head, sha: 'f'.repeat(40) } });
    expect(inspectRun(16)).toBeUndefined();
    github.mockReturnValueOnce({ ...capture, event: 'workflow_dispatch' });
    expect(() => inspectRun(17)).toThrow();
  });

  it('checks the full file list including moves and updates only the bot comment', async () => {
    const { folders, comment, captionBlock } = await import('../lib/marketing-video/github');
    github.mockReturnValueOnce([
      { previous_filename: 'marketing/videos/old/video.toml', filename: 'marketing/videos/new/video.toml' },
    ]);
    expect(folders(pr)).toEqual(['new', 'old']);
    github.mockReturnValueOnce([]);
    expect(() => folders(pr)).toThrow('Incomplete');
    const body = '<!-- boardsesh-marketing-videos -->';
    github.mockReturnValueOnce([
      { id: 1, user: { login: 'author' }, body },
      { id: 2, user: status.creator, body },
    ]);
    comment(pr, [captionBlock('one </pre> <a>')]);
    expect(github.mock.calls.at(-1)).toContain('repos/example/boardsesh/issues/comments/2');
    expect(github.mock.calls.at(-1)).toContain('PATCH');
    expect(captionBlock('<a>&')).toBe('<pre>&lt;a&gt;&amp;</pre>');
  });

  it('requires the latest bot status to match the receipt on release', async () => {
    const { assertPreviewStatus } = await import('../lib/marketing-video/github');
    github.mockReturnValueOnce([status]);
    assertPreviewStatus(pr, 'verified');
    expect(github.mock.calls[0][1]).toContain('/commits/' + head + '/statuses?');
    for (const entries of [
      [{ ...status, state: 'failure' }, status],
      [{ ...status, description: 'old' }],
      [{ ...status, creator: { login: 'author' } }],
      [],
    ]) {
      github.mockReturnValueOnce(entries);
      expect(() => assertPreviewStatus(pr, 'verified')).toThrow('No passing status');
    }
  });

  it('waits for the current PR status and blocks on missing or failed previews', () => {
    const script = `
    gh() {
      [[ "$2" == "repos/$GITHUB_REPOSITORY/commits/$HEAD_SHA/statuses?per_page=100" ]] || return 1
      printf '%s' "$STATUSES"
    }
    sleep() { exit 42; }
    source scripts/wait-marketing-preview.sh
    `;
    function gate(entries: unknown[]) {
      return spawnSync('bash', ['-c', script], {
        env: { ...process.env, PR: '42', HEAD_SHA: head, STATUSES: JSON.stringify(entries) },
      }).status;
    }
    expect(gate([status])).toBe(0);
    expect(gate([{ ...status, state: 'failure' }, status])).toBe(1);
    expect(gate([{ ...status, state: 'pending' }, status])).toBe(42);
    expect(gate([{ ...status, context: 'marketing-video/123' }])).toBe(42);
    expect(gate([{ ...status, creator: { login: 'author' } }])).toBe(42);
  });

  it('loads only small recipe files from Git objects, independent of the checked out tree', () => {
    fakeGit.root = mkdtempSync(join(tmpdir(), 'marketing-git-'));
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    git('init', '--quiet');
    const path = join(fakeGit.root, 'marketing/videos/demo');
    createProject(path, 'demo');
    git('add', 'marketing');
    const revision = git('write-tree');
    writeFileSync(join(path, 'video.toml'), 'not the reviewed project');
    const projects = readProjects(revision, ['demo', 'removed'], join(fakeGit.root, 'out'));
    expect(projects.map((project) => project.id)).toEqual(['demo']);
    symlinkSync('caption.md', join(path, 'alias.md'));
    git('add', 'marketing/videos/demo/alias.md');
    expect(() => readProjects(git('write-tree'), ['demo'], join(fakeGit.root, 'bad'))).toThrow('Only small');
    writeFileSync(join(path, 'a.mp4'), 'raw');
    git('add', 'marketing/videos/demo/a.mp4');
    expect(() => readProjects(git('write-tree'), ['demo'], join(fakeGit.root, 'media'))).toThrow('Use video:add');
  });

  it('keeps native capture unprivileged and downloads each optional platform under its own directory', () => {
    const workflow = (name: string) => readFileSync('.github/workflows/marketing-video-' + name + '.yml', 'utf8');
    expect(workflow('capture')).not.toContain('secrets.');
    expect(workflow('capture')).toContain("'xcode-27'");
    expect(workflow('preview')).not.toContain('INSTAGRAM_ACCESS_TOKEN');
    for (const platform of ['ios', 'android']) {
      expect(workflow('preview')).toContain('pattern: takes-' + platform + '\n          merge-multiple: true');
      expect(workflow('preview')).toContain('/video-takes/takes-' + platform);
    }
    expect(workflow('release')).not.toContain('download-artifact');
    expect(workflow('release')).toContain('ref: ${{ github.workflow_sha }}');
  });
});
