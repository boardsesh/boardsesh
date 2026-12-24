import { describe, expect, it } from 'vitest';
import {
  checkAppChanges,
  requireCheckedMerge,
  requireLiveTip,
  requireProtection,
  type GithubRead,
} from './release-ota-guard.ts';

const head = 'a'.repeat(40);
const merged = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const branch = 'release/ios/2.9.0';
const repository = { full_name: 'boardsesh/boardsesh' };

function evidence() {
  const pull = {
    number: 123,
    merged: true,
    state: 'closed',
    merge_commit_sha: merged,
    base: { ref: branch, repo: repository },
    head: { sha: head, ref: 'fix/queue', repo: repository },
  };
  const checks = ['ci-status', 'release-ota-check'].map((name, index) => ({
    name,
    check_suite: { id: index + 1 },
    head_sha: head,
    app: { id: 15368 },
    status: 'completed',
    conclusion: 'success',
  }));
  const runs = ['ci.yml', 'mobile-release-pr.yml'].map((file, index) => ({
    id: index + 1,
    head_sha: head,
    event: 'pull_request',
    check_suite_id: index + 1,
    path: `.github/workflows/${file}`,
    display_title: `OTA #123 on ${branch} at ${head}`,
    head_branch: pull.head.ref,
    repository,
    head_repository: repository,
    conclusion: 'success',
    pull_requests: [pull],
  }));
  const result = { pull, checks, runs, mergedTree: tree };
  const read: GithubRead = <T>(path: string) => {
    if (path === 'pulls/123') {
      return pull as T;
    }
    if (path === `git/commits/${head}`) {
      return { tree: { sha: tree } } as T;
    }
    if (path === `git/commits/${merged}`) {
      return { tree: { sha: result.mergedTree } } as T;
    }
    if (path.startsWith(`commits/${head}/check-runs?`)) {
      return { check_runs: checks } as T;
    }
    const found = runs.filter((run) => path.startsWith(`actions/workflows/${run.path.split('/').at(-1)}/runs?`));
    if (!found.length) {
      throw new Error(`Unexpected request ${path}`);
    }
    return { workflow_runs: found } as T;
  };
  return Object.assign(result, { read });
}

describe('maintenance merge admission', () => {
  it('handles squash merges after automatic topic branch deletion', () => {
    const { read, runs } = evidence();
    for (const run of runs) {
      run.pull_requests.length = 0;
    }
    expect(requireCheckedMerge(branch, 123, merged, read)).toBe(head);
  });

  it.each([
    ['success', 'success', true],
    ['failure', 'success', true],
    ['success', 'failure', false],
    ['success', 'pending', false],
  ] as const)('uses the latest suite when %s precedes %s', (before, after, accepted) => {
    const { checks, runs, read } = evidence();
    checks[1].conclusion = before;
    checks.push({
      ...checks[1],
      check_suite: { id: 3 },
      conclusion: after,
      status: after === 'pending' ? 'queued' : 'completed',
    });
    runs.push({ ...runs[1], id: 3, check_suite_id: 3, conclusion: 'in_progress' });
    const admit = () => requireCheckedMerge(branch, 123, merged, read);
    if (accepted) {
      expect(admit()).toBe(head);
    } else {
      expect(admit).toThrow('release-ota-check');
    }
  });

  it('rechecks the live release and main tips after waiting', () => {
    const read: GithubRead = <T>(path: string) =>
      ({ object: { sha: path === 'git/ref/heads/main' ? head : merged } }) as T;
    requireLiveTip('main', head, read);
    requireLiveTip(branch, merged, read);
    expect(() => requireLiveTip(branch, head, read)).toThrow('moved');
    expect(() => requireLiveTip('main', merged, read)).toThrow('moved');
  });

  const corruptions: Record<string, (fixture: ReturnType<typeof evidence>) => void> = {
    'closed unmerged PR': ({ pull }) => {
      pull.merged = false;
    },
    'other platform': ({ pull }) => {
      pull.base.ref = 'release/android/2.9.0';
    },
    'different merge': ({ pull }) => {
      pull.merge_commit_sha = head;
    },
    'tree changed during merge': (fixture) => {
      fixture.mergedTree = merged;
    },
    'absent CI': ({ checks }) => {
      checks.length = 0;
    },
    'failed CI': ({ checks }) => {
      checks[0].conclusion = 'failure';
    },
    'stale CI': ({ checks }) => {
      checks[0].head_sha = merged;
    },
    'skipped release preview': ({ checks }) => {
      checks[1].conclusion = 'skipped';
    },
    'different app': ({ checks }) => {
      checks[0].app.id = 1;
    },
    'different PR': ({ runs }) => {
      runs[1].display_title = 'unrelated';
    },
    'unrelated workflow run': ({ runs }) => {
      runs[0].check_suite_id = 99;
    },
  };
  it.each(Object.entries(corruptions))('stops on %s', (_label, change) => {
    const input = evidence();
    change(input);
    expect(() => requireCheckedMerge(branch, 123, merged, input.read)).toThrow();
  });

  it.each([
    'packages/mobile/modules/foo/src/a.ts',
    'packages/mobile/app.config.ts',
    'packages/mobile/src/Board.mm',
    'packages/mobile/plugins/native.ts',
    '.github/workflows/ci.yml',
    'pnpm-lock.yaml',
    'packages/backend/src/server.ts',
    'scripts/mobile-release-ota.ts',
    'packages/shared/sample/src/package.json',
    'packages/shared-schema/src/schema.ts',
  ])('blocks non-OTA change %s', (path) => {
    expect(() => checkAppChanges(['packages/mobile/app/index.tsx', path])).toThrow('Outside');
  });

  it('allows shared logic, translations and a version-specific patch', () => {
    expect(() =>
      checkAppChanges([
        'packages/shared/queue/src/order.ts',
        'packages/shared/i18n/locales/es/play.json',
        'packages/mobile/src/components/Climb.tsx',
        'docs/mobile/queue.md',
      ]),
    ).not.toThrow();
    expect(() => checkAppChanges(['docs/only.md'])).toThrow('No app');
  });
});

describe('effective release protection', () => {
  const policy = [
    ...['pull_request', 'update', 'deletion', 'non_fast_forward'].map((type, index) => ({
      ruleset_id: index + 1,
      type,
    })),
    {
      ruleset_id: 5,
      type: 'required_status_checks',
      parameters: { required_status_checks: [{ context: 'ci-status', integration_id: 15368 }] },
    },
  ];
  const tagRules = {
    target: 'tag',
    enforcement: 'active',
    conditions: {
      ref_name: { include: ['refs/tags/release/*', 'refs/tags/build-*', 'refs/tags/fingerprint-*'], exclude: [] },
    },
    rules: ['creation', 'update', 'deletion'].map((type) => ({ type })),
  };
  function reader(rules = policy, tags = tagRules): GithubRead {
    return <T>(path: string) => {
      if (path.startsWith('rulesets/')) {
        return tags as T;
      }
      if (path.startsWith('rules/branches/main?')) {
        return structuredClone(policy) as T;
      }
      if (path.startsWith('rules/branches/release%2Fios%2F2.9.0?')) {
        return structuredClone(rules) as T;
      }
      throw new Error('Bad path');
    };
  }
  it('requires the same live ruleset identities, parameters and tag protections', () => {
    requireProtection(branch, reader([...policy].reverse()));
    expect(() => requireProtection(branch, reader([]))).toThrow('rulesets');
    expect(() => requireProtection(branch, reader(policy.map((rule) => ({ ...rule, ruleset_id: 99 }))))).toThrow(
      'rulesets',
    );
    expect(() => requireProtection(branch, reader(policy, { ...tagRules, enforcement: 'disabled' }))).toThrow(
      'protected',
    );
  });
});
