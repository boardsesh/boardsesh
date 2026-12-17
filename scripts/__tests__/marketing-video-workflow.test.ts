import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../lib/marketing-video/scaffold';
import { loadProject } from '../lib/marketing-video/project';
import { archiveHintKey, capturePlan } from '../lib/marketing-video/capture-plan';
import { approvedOrigin } from '../lib/marketing-video/storage';
import { readProjects, renderIdentity } from '../lib/marketing-video/inputs';

const github = vi.hoisted(() => vi.fn());
const statusWrites = vi.hoisted(() => [] as { context: string; state: string; description: string }[]);
const fakeGit = vi.hoisted(() => ({ root: '' }));
vi.mock('node:child_process', async (original) => {
  const commands = await original<typeof import('node:child_process')>();
  return {
    ...commands,
    execFileSync(command: string, args: string[], options: { input?: string }) {
      if (command === 'gh') {
        if (options.input && args[1].includes('/statuses/')) {
          statusWrites.push(JSON.parse(options.input));
        }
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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  github.mockReset();
  statusWrites.length = 0;
  if (fakeGit.root) {
    rmSync(fakeGit.root, { recursive: true, force: true });
    fakeGit.root = '';
  }
});

describe('marketing video workflow', () => {
  it('skips native jobs for a fresh caption PR and falls back when the approved video is missing', async () => {
    fakeGit.root = mkdtempSync(join(tmpdir(), 'video-caption-'));
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    git('init', '--quiet');
    const path = join(fakeGit.root, 'marketing/videos/demo');
    createProject(path, 'demo');
    writeFileSync(
      join(path, 'video.toml'),
      `id = "demo"
format = "reel"
[[scenes]]
type = "app"
story = "year-recap-player--top-board"
duration = 4
[publish.instagram]
post_id = "demo"
caption = "caption.md"`,
    );
    git('add', 'marketing');
    const key = archiveHintKey(renderIdentity(loadProject(path), git('write-tree')));
    writeFileSync(join(path, 'caption.md'), 'The edited caption');
    git('add', 'marketing');
    const next = git('write-tree');
    const project = loadProject(path);
    const digest = 'd'.repeat(64);
    let present = true;
    const read = vi.fn((url: string, options: RequestInit) => {
      if (url === approvedOrigin + '/' + key) {
        return new Response(digest);
      }
      if (present && url === approvedOrigin + '/demo/' + digest + '.mp4' && options.method === 'HEAD') {
        return new Response(null, { headers: { 'content-length': '256', 'content-type': 'video/mp4' } });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', read);
    expect(await capturePlan([project], next)).toMatchObject({ ids: [], platforms: [] });
    const android = {
      ...project,
      id: 'other',
      scenes: [{ type: 'app', platform: 'android', duration: 5, story: 'home--feed' } as const],
    };
    expect(await capturePlan([project, android], next)).toMatchObject({ ids: ['other'], platforms: ['android'] });
    present = false;
    expect(await capturePlan([project], next)).toMatchObject({ ids: ['demo'], platforms: ['ios'] });
  });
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

  it('keeps first previews in the rollup and blocks a previously green head on failure or expiry', async () => {
    const { status: report, assertPreviewStatus } = await import('../lib/marketing-video/github');
    github.mockReturnValueOnce([]);
    report(pr, 'success', 'verified');
    expect(statusWrites).toMatchObject([{ state: 'success', context: 'marketing-video/42', description: 'verified' }]);
    statusWrites.length = 0;
    github.mockReturnValueOnce([status]);
    report(pr, 'failure', 'Preview expired');
    expect(statusWrites).toMatchObject([
      { context: 'ci-status', state: 'failure' },
      { context: 'marketing-video/42', state: 'failure' },
    ]);
    const failed = statusWrites.map((entry) => ({ ...entry, creator: status.creator }));
    github.mockReturnValueOnce([failed[0], status]);
    expect(() => assertPreviewStatus(pr, 'verified')).toThrow('No passing');
    statusWrites.length = 0;
    github.mockReturnValueOnce(failed);
    report(pr, 'pending', 'Rendering again');
    expect(statusWrites.map((entry) => entry.state)).toEqual(['pending', 'pending']);
    const retry = statusWrites.map((entry) => ({ ...entry, creator: status.creator }));
    statusWrites.length = 0;
    for (const check_runs of [
      [],
      [{ app: { id: 15368 }, head_sha: '0'.repeat(40), name: 'ci-status' }],
      [{ app: { id: 1 }, head_sha: head, name: 'ci-status' }],
    ]) {
      github.mockReturnValueOnce(retry).mockReturnValueOnce({ check_runs });
      expect(() => report(pr, 'success', 'verified')).toThrow('Wait for the ci-status job');
      expect(statusWrites).toEqual([]);
    }
    github
      .mockReturnValueOnce(retry)
      .mockReturnValueOnce({ check_runs: [{ app: { id: 15368 }, head_sha: head, name: 'ci-status' }] });
    report(pr, 'success', 'verified');
    expect(statusWrites).toMatchObject([
      { context: 'marketing-video/42', state: 'success' },
      { context: 'ci-status', state: 'success' },
    ]);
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
