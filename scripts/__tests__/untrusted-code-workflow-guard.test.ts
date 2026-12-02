/// <reference types="node" />

// Guard: a workflow that can run in the default branch's context must not check
// out a computed ref (a PR head, a dispatch input, a job output) and then execute
// code from it. Whatever such a run writes to shared Actions storage is visible
// to every branch and PR, and its secrets belong to the default branch.
//
// PR-authored code belongs in a `pull_request` run, or in a run handed off to a
// `ci-sandbox/*` branch (scripts/lib/ci-sandbox.cjs). A checkout that is
// genuinely safe goes in ALLOWED below with the reason a reviewer can check.

import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import * as appBuildInputs from '../lib/app-build-inputs.mjs';

type Step = { name?: string; id?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { if?: string; steps?: Step[]; uses?: string };
type Workflow = { on?: unknown; true?: unknown; jobs?: Record<string, Job> };

const WORKFLOW_DIR = resolve(import.meta.dirname, '../../.github/workflows');

// Events whose runs execute with the default branch's ref, or (workflow_call) the
// caller's, which may be the default branch.
const DEFAULT_BRANCH_EVENTS = new Set([
  'workflow_dispatch',
  'schedule',
  'issue_comment',
  'issues',
  'pull_request_target',
  'workflow_run',
  'workflow_call',
  'merge_group',
  'repository_dispatch',
  'create',
  'delete',
  'release',
]);

// Checkout refs that always resolve to the run's own trusted commit.
const TRUSTED_REF_TERMS = new Set([
  'github.sha',
  'github.workflow_sha',
  'github.ref',
  'github.ref_name',
  'github.event.repository.default_branch',
]);

/**
 * `<workflow file> <checkout ref>` → why executing that checkout cannot run
 * unreviewed code in a default-branch run. Every entry must still match a
 * checkout; stale ones fail.
 */
const ALLOWED: Record<string, string> = {
  'public-page-startup.yml ${{ env.CANDIDATE_SHA }}':
    'Before either checkout, trusted inline Validate immutable revisions checks both full SHAs and requires dispatch inputs to be ancestors of github.workflow_sha via fail-closed API comparisons; same-repository pull_request runs keep their pinned event head.',
  'public-page-startup.yml ${{ env.BASELINE_SHA }}':
    'Before either checkout, trusted inline Validate immutable revisions checks both full SHAs and requires dispatch inputs to be ancestors of github.workflow_sha via fail-closed API comparisons; same-repository pull_request runs keep their pinned event base.',

  'expo-web-preview.yml ${{ needs.inspect.outputs.head_repository }} ${{ needs.inspect.outputs.head_sha }}':
    'The inspect job runs only on ci-sandbox/web-preview refs and validates an exact trusted deployment request against the live PR head. Only its approved repository and SHA reach this secret-free, read-only build job; the trusted publisher independently revalidates the request.',
  'mobile-ota-preview.yml ${{ needs.gate.outputs.head_sha }}':
    'The gate emits action=publish only on a pull_request run (PR-scoped) or on its own ci-sandbox/ota-preview branch; a default-branch dispatch becomes action=handoff. The gate tests below execute it.',
  "mobile-ota-preview.yml ${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && needs.gate.outputs.head_sha || github.workflow_sha }}":
    'Same-repo pull_request runs use their pinned PR head. A manual dispatch requires repository write access and pins its selected workflow commit; default-branch dispatches hand off before this publish job, and sandbox runs retain that trusted workflow SHA.',
  'db-migration-renumber.yml ${{ needs.gate.outputs.branch }}':
    'The gate sets run=true only on its own ci-sandbox/db-renumber branch, and the job holds no secret; a default-branch dispatch sets handoff=true instead. The gate tests below execute it.',
  'mobile-e2e-gate.yml ${{ needs.resolve.outputs.sha }}':
    'On main or release/*, resolve refuses a commit that is not an ancestor of the run commit.',
  'mobile-e2e-gate.yml ${{ needs.resolve.outputs.sha || github.sha }}':
    'On main or release/*, resolve refuses a commit that is not an ancestor of the run commit; the fallback is the run commit.',
  'e2e-tests.yml ${{ inputs.ref }}':
    'Only mobile-e2e-gate.yml passes a ref, after its resolve job checked it; a dispatch leaves it empty (the run ref).',
  'mobile-ota-boot-check.yml ${{ needs.resolve.outputs.commit }}':
    "On main or release/*, a dispatch's commit must be an ancestor of the run commit; the daily stable call passes a staged main commit.",
  'mobile-screenshots-ios.yml ${{ needs.setup.outputs.source_sha }}':
    'An exact immutable uploaded-build receipt binds the source to a trusted main native workflow and main ancestry; a dispatch uses its own run commit.',
  'mobile-screenshots-android.yml ${{ needs.gate.outputs.source_sha }}':
    'An exact immutable uploaded-build receipt binds the source to a trusted main native workflow and main ancestry; a dispatch uses its own run commit.',
  'duo-startup-diagnostics.yml ${{ needs.validate-source.outputs.source-sha }}':
    'Runs only on a dispatch from main; validate-source refuses anything but a full 40-character commit that is an ancestor of origin/main.',
  'mobile-screenshot-cache-recovery.yml ${{ needs.validate-source.outputs.source-sha }}':
    'Runs only on a dispatch from main; validate-source refuses anything but a full 40-character commit that is an ancestor of origin/main.',
  'mobile-store-videos-pipeline.yml ${{ inputs.source_sha }}':
    'Its one caller, mobile-store-videos.yml, passes the source_sha that scripts/store-videos-gate.ts (checked out at github.sha) prints: the main head, or a pinned main ancestor on the same marketing version (sourceStillOnMain).',
  'mobile-store-draft.yml ${{ steps.ref.outputs.sha }}':
    'An immutable uploaded-build source verified in main history, or an explicit release_sha proven to be in main history.',
  'mobile-store-draft.yml ${{ steps.candidate.outputs.ios_build_sha }}':
    'The commit behind a build-ios-* tag, which only the release App may create (tag ruleset).',
  'mobile-store-draft.yml ${{ steps.candidate.outputs.android_build_sha }}':
    'The commit behind a build-android-* tag, which only the release App may create (tag ruleset).',
  'ios-testflight-rn.yml ${{ steps.source.outputs.source_sha }}':
    'Trusted current-main release tooling validates stamped source ancestry and version-only provenance before a source checkout; a forced dispatch is the trusted run commit.',
  'ios-testflight-rn.yml ${{ needs.gate.outputs.source_sha }}':
    'The main-only gate validated the native stamp and source ancestry using trusted control tooling before providing this binary source.',
  'android-apk-rn.yml ${{ steps.source.outputs.source_sha }}':
    'Trusted current-main release tooling validates stamped source ancestry and version-only provenance before a source checkout; a forced dispatch is the trusted run commit.',
  'android-apk-rn.yml ${{ needs.gate.outputs.source_sha }}':
    'The main-only gate validated the native stamp and source ancestry using trusted control tooling before providing this binary source.',
  'mobile-store-draft.yml::ios::Take listing text from the selected binary source':
    'Copies only fastlane/metadata text from the exact uploaded source already verified in main history; trusted current workflow tooling remains in place.',
  'mobile-store-draft.yml::android::Take listing text from the selected binary source':
    'Copies only fastlane/metadata text from the exact uploaded source already verified in main history; trusted current workflow tooling remains in place.',
  'postgres-image-publisher.yml ${{ inputs.expected_main_sha }}':
    'validate-main fails unless expected_main_sha equals github.sha and the live main head.',
  // Run steps whose git checkout arguments come from a variable (`file::job::step`).
  'mobile-ota-backport.yml::backport::Locate the release anchor and prepare the hotfix tree':
    'Checks out the approved release anchor or an exact source_sha already on main and descended from that anchor. The baseline and patched tree must match the approved full native runtime; only fix_commits already on main can be applied (mobile-ota-backport-fix-commits.test.ts).',
  'mobile-ota-check.yml::ota-check::Prepare the baseline and merge trees':
    'Runs on branch pushes and same-repository PRs. Compares the selected base commit with its merge of the already-checked-out head.',
  'mobile-store-submit.yml::submit-ios::Take the listing text from the selected release commit':
    'Copies only fastlane/metadata text from the release merge commit on main; nothing from it is executed.',
  'ota-image-bump.yml::bump::Open or update the bump PRs':
    'Creates the bump branch from origin/main; the variable is the new branch name, not the source.',
  'production-deploy.yml::push-promoted-changelog::Push promoted changelog to main':
    'Detached worktree of origin/main; the variable is the RUNNER_TEMP path.',
};

function triggers(workflow: Workflow): Record<string, unknown> {
  // YAML 1.1 reads a bare `on:` key as boolean true.
  const raw = workflow.on ?? workflow.true;
  if (typeof raw === 'string') return { [raw]: null };
  if (Array.isArray(raw)) return Object.fromEntries(raw.map((event: string) => [event, null]));
  return (raw ?? {}) as Record<string, unknown>;
}

function pushReachesMain(config: unknown): boolean {
  if (config === null || typeof config !== 'object') return true;
  const { branches, tags } = config as { branches?: string[]; tags?: string[] };
  if (Array.isArray(branches)) return branches.some((branch) => ['main', '*', '**'].includes(branch));
  return !Array.isArray(tags);
}

function runsInDefaultBranchContext(workflow: Workflow): boolean {
  return Object.entries(triggers(workflow)).some(
    ([event, config]) => DEFAULT_BRANCH_EVENTS.has(event) || (event === 'push' && pushReachesMain(config)),
  );
}

/** Terms of a `${{ a || b && 'c' }}` expression, or null for a literal ref. */
function expressionTerms(ref: string): string[] | null {
  const expressions = [...ref.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((match) => match[1] ?? '');
  if (expressions.length === 0) return null;
  return expressions
    .flatMap((expression) => expression.split(/\|\||&&|==|!=|[()!]/))
    .map((term) => term.trim())
    .filter((term) => term.length > 0 && !/^'[^']*'$/.test(term) && term !== 'true' && term !== 'false');
}

/** A scalar `with:` input as written ('' when absent); YAML may hand back a number or boolean. */
function scalarInput(step: Step, name: string): string {
  const input = step.with?.[name];
  return typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean'
    ? String(input).trim()
    : '';
}

const checkoutRef = (step: Step) => scalarInput(step, 'ref');

function isTrustedRef(ref: string, workflow: Workflow): boolean {
  if (ref === '') return true;
  const terms = expressionTerms(ref);
  if (terms === null) return true;
  const hasTarget = 'pull_request_target' in triggers(workflow);
  return terms.every(
    (term) =>
      TRUSTED_REF_TERMS.has(term) ||
      // Empty outside pull_request events; pull_request_target fills it with the PR head.
      (!hasTarget && (term.startsWith('github.event.pull_request.') || term === 'github.event_name')) ||
      term === 'github.repository',
  );
}

/** True when a step runs code from the workspace a computed checkout may have filled. */
function executes(step: Step): boolean {
  if (typeof step.run === 'string' || (step.uses ?? '').startsWith('./')) return true;
  // setup-vp (and friends) can install the workspace, running its lifecycle scripts.
  const runInstall = scalarInput(step, 'run-install');
  if (runInstall !== '' && runInstall !== 'false') return true;
  // A github-script step that loads a module from disk runs whatever the checkout put there.
  const script = step.with?.script;
  if ((step.uses ?? '').startsWith('actions/github-script@') && typeof script === 'string') {
    return [...script.matchAll(/\b(?:require|import)\s*\(\s*([^)]*)\)/g)].some(
      ([, target]) =>
        !/^['"`](?:node:)?(?:fs|path|os|crypto|child_process|util|url|zlib)['"`]$/.test(target?.trim() ?? ''),
    );
  }
  return false;
}

const isCheckout = (step: Step) => (step.uses ?? '').startsWith('actions/checkout@');
const PR_FETCH = /gh pr checkout|refs\/pull\/|\bpull\/(?:\$\{?[A-Za-z_]+\}?|[0-9]+)\/head/;
// `git checkout|switch|worktree add` whose arguments come from a variable or expression.
const COMPUTED_GIT_CHECKOUT =
  /\bgit\s+(?:-C\s+\S+\s+)?(?:checkout|switch|worktree\s+add)\b[^\n]*(?:\$\{\{|\$[A-Za-z_{])/;

/** A checkout of another repository is computed code no matter which ref it names. */
function foreignRepository(step: Step): boolean {
  const repository = scalarInput(step, 'repository');
  return repository !== '' && repository.replace(/\s+/g, '') !== '${{github.repository}}';
}

function findViolations(files: Array<{ file: string; workflow: Workflow }>) {
  const violations: string[] = [];
  const used = new Set<string>();
  for (const { file, workflow } of files) {
    if (!runsInDefaultBranchContext(workflow)) continue;
    for (const [jobName, job] of Object.entries(workflow.jobs ?? {})) {
      const steps = job.steps ?? [];
      steps.forEach((step, index) => {
        const where = `${file}::${jobName}::${step.name ?? step.uses ?? step.id ?? index}`;
        if (typeof step.run === 'string' && (PR_FETCH.test(step.run) || COMPUTED_GIT_CHECKOUT.test(step.run))) {
          if (ALLOWED[where]) used.add(where);
          else violations.push(`${where}: checks out a pull request or computed ref in a run step`);
        }
        if (!isCheckout(step)) return;
        const foreign = foreignRepository(step);
        if (!foreign && isTrustedRef(checkoutRef(step), workflow)) return;
        if (!steps.slice(index + 1).some(executes)) return;
        const key = foreign
          ? `${file} ${scalarInput(step, 'repository')} ${checkoutRef(step)}`
          : `${file} ${checkoutRef(step)}`;
        if (ALLOWED[key]) used.add(key);
        else
          violations.push(
            `${where}: checks out ${foreign ? 'another repository' : checkoutRef(step)} and later runs code`,
          );
      });
    }
  }
  return { violations, used };
}

function loadWorkflows() {
  return readdirSync(WORKFLOW_DIR)
    .filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'))
    .map((file) => ({ file, workflow: parse(readFileSync(resolve(WORKFLOW_DIR, file), 'utf8')) as Workflow }));
}

describe('default-branch workflows never execute unreviewed checkouts', () => {
  const workflows = loadWorkflows();
  const { violations, used } = findViolations(workflows);

  it('finds no computed checkout followed by a run step outside the allowlist', () => {
    expect(violations).toEqual([]);
  });

  it('keeps every allowlist entry live and justified', () => {
    for (const [key, reason] of Object.entries(ALLOWED)) {
      expect(used.has(key), `stale allowlist entry ${key}`).toBe(true);
      expect(reason.length, `justify ${key}`).toBeGreaterThan(40);
    }
  });

  it('flags a PR-head checkout under pull_request_target', () => {
    const workflow = parse(
      [
        'on: { pull_request_target: {} }',
        'jobs:',
        '  build:',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: { ref: "${{ github.event.pull_request.head.sha }}" }',
        '      - run: npm install',
      ].join('\n'),
    ) as Workflow;
    expect(findViolations([{ file: 'x.yml', workflow }]).violations).toHaveLength(1);
  });

  it('flags a dispatch that checks out a job output and runs it', () => {
    const workflow = parse(
      [
        'on: { workflow_dispatch: {} }',
        'jobs:',
        '  build:',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: { ref: "${{ needs.gate.outputs.head_sha }}" }',
        '      - uses: ./.github/actions/setup',
      ].join('\n'),
    ) as Workflow;
    expect(findViolations([{ file: 'x.yml', workflow }]).violations).toHaveLength(1);
  });

  it('flags gh pr checkout in a comment-triggered run', () => {
    const workflow = parse(
      ['on: { issue_comment: {} }', 'jobs:', '  build:', '    steps:', '      - run: gh pr checkout 5 && make'].join(
        '\n',
      ),
    ) as Workflow;
    expect(findViolations([{ file: 'x.yml', workflow }]).violations).toHaveLength(1);
  });

  it('flags installs, module loads, foreign repositories and git checkouts of computed code', () => {
    const job = (steps: string[]) =>
      parse(['on: { workflow_dispatch: {} }', 'jobs:', '  build:', '    steps:', ...steps].join('\n')) as Workflow;
    const computed = ['      - uses: actions/checkout@v4', '        with: { ref: "${{ needs.gate.outputs.sha }}" }'];
    const cases = [
      job([...computed, '      - uses: voidzero-dev/setup-vp@v1', '        with: { run-install: true }']),
      job([
        ...computed,
        '      - uses: actions/github-script@v7',
        '        with:',
        '          script: require(`${process.env.GITHUB_WORKSPACE}/scripts/x.cjs`)',
      ]),
      job([
        '      - uses: actions/checkout@v4',
        '        with: { repository: "${{ inputs.fork }}" }',
        '      - run: make',
      ]),
      job(['      - run: git checkout "$PR_SHA" && make']),
      job(['      - run: git worktree add ../pr "${{ inputs.sha }}"']),
    ];
    for (const workflow of cases) expect(findViolations([{ file: 'x.yml', workflow }]).violations).toHaveLength(1);
    const builtinOnly = job([
      ...computed,
      '      - uses: actions/github-script@v7',
      '        with: { script: "const fs = require(\'fs\')" }',
    ]);
    expect(findViolations([{ file: 'y.yml', workflow: builtinOnly }]).violations).toEqual([]);
  });

  it('ignores pull_request-only workflows and trusted refs', () => {
    const prOnly = parse(
      [
        'on: { pull_request: {} }',
        'jobs:',
        '  build:',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: { ref: "${{ github.event.pull_request.head.sha }}" }',
        '      - run: npm test',
      ].join('\n'),
    ) as Workflow;
    const trusted = parse(
      [
        'on: { push: { branches: [main] }, pull_request: {} }',
        'jobs:',
        '  build:',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: { ref: "${{ github.event.pull_request.head.sha || github.sha }}" }',
        '      - run: npm test',
      ].join('\n'),
    ) as Workflow;
    expect(findViolations([{ file: 'a.yml', workflow: prOnly }]).violations).toEqual([]);
    expect(findViolations([{ file: 'b.yml', workflow: trusted }]).violations).toEqual([]);
  });
});

// The two sandboxed workflows rely on their gate refusing to run PR code on any
// ref but their own sandbox branch. Execute the real gate scripts to prove it.
type GateResult = Map<string, unknown>;

async function runGateStep(
  file: string,
  job: string,
  stepId: string,
  github: unknown,
  context: unknown,
): Promise<GateResult> {
  const workflow = parse(readFileSync(resolve(WORKFLOW_DIR, file), 'utf8')) as Workflow;
  const script = workflow.jobs?.[job]?.steps?.find((step) => step.id === stepId)?.with?.script;
  if (typeof script !== 'string') throw new Error(`${file}: missing ${job}.${stepId} script`);
  const outputs: GateResult = new Map();
  const core = {
    setOutput: (key: string, value: unknown) => outputs.set(key, value),
    setFailed: (message: string) => {
      throw new Error(message);
    },
    info: vi.fn(),
    notice: vi.fn(),
    warning: vi.fn(),
  };
  // Inject the imported module: Vitest's VM cannot dynamically import inside new Function.
  const executable = script.replace(
    /await import\(`\$\{process.env.GITHUB_WORKSPACE\}\/scripts\/lib\/app-build-inputs.mjs`\)/g,
    'appBuildInputs',
  );
  // oxlint-disable-next-line no-implied-eval
  const run = new Function(
    'github',
    'context',
    'core',
    'appBuildInputs',
    `return (async () => {\n${executable}\n})();`,
  ) as (github: unknown, context: unknown, core: unknown, appBuildInputs: unknown) => Promise<void>;
  await run(github, context, core, appBuildInputs);
  return outputs;
}

const repo = { owner: 'boardsesh', repo: 'boardsesh' };
const headSha = 'c'.repeat(40);

describe('mobile-ota-preview gate', () => {
  const github = {
    paginate: vi.fn(async () => [{ filename: 'packages/mobile/src/app.tsx' }]),
    rest: {
      pulls: {
        listFiles: vi.fn(),
        get: vi.fn(async () => ({ data: { state: 'open', head: { sha: headSha } } })),
      },
      actions: { createWorkflowDispatch: vi.fn() },
      repos: { getCollaboratorPermissionLevel: vi.fn() },
    },
  };
  const dispatchOn = (ref: string) => ({
    eventName: 'workflow_dispatch',
    ref,
    repo,
    payload: { inputs: { pr: '42' }, repository: { default_branch: 'main' } },
  });

  it.each([
    'refs/heads/main',
    'refs/heads/release/next',
    'refs/heads/feature',
    'refs/heads/ci-sandbox/ota-preview/pr-4/1',
  ])('hands a dispatch on %s off instead of publishing', async (ref) => {
    const outputs = await runGateStep('mobile-ota-preview.yml', 'gate', 'decide', github, dispatchOn(ref));
    expect(outputs.get('action')).toBe('handoff');
  });

  it('publishes on its own sandbox branch', async () => {
    const outputs = await runGateStep(
      'mobile-ota-preview.yml',
      'gate',
      'decide',
      github,
      dispatchOn('refs/heads/ci-sandbox/ota-preview/pr-42/9001'),
    );
    expect(outputs.get('action')).toBe('publish');
    expect(outputs.get('head_sha')).toBe(headSha);
  });

  it.each([
    'packages/backend/src/server.ts',
    'packages/db/src/schema/app/users.ts',
    'packages/mobile/src/__tests__/queue.test.ts',
    'packages/mobile/.maestro/login.yaml',
    'packages/mobile/screenshot-fixtures/operations.json',
    'packages/mobile/src/lib/auth.web.ts',
  ])('does not build for an unrelated revision: %s', async (filename) => {
    const client = { ...github, paginate: vi.fn(async () => [{ filename }]) };
    const outputs = await runGateStep(
      'mobile-ota-preview.yml',
      'gate',
      'decide',
      client,
      dispatchOn('refs/heads/main'),
    );
    expect(outputs.get('action')).toBe('cleanup');
    expect(outputs.get('cleanup_reason')).toBe('no-mobile');
  });

  it('does not miss native inputs renamed into an unrelated directory', async () => {
    const client = {
      ...github,
      paginate: vi.fn(async () => [
        {
          filename: 'docs/retired.ts',
          previous_filename: 'packages/mobile/src/app.tsx',
        },
      ]),
    };
    const outputs = await runGateStep(
      'mobile-ota-preview.yml',
      'gate',
      'decide',
      client,
      dispatchOn('refs/heads/main'),
    );
    expect(outputs.get('action')).toBe('handoff');
  });

  it('rejects the API file limit rather than skipping a possibly truncated app diff', async () => {
    const client = {
      ...github,
      paginate: vi.fn(async () => Array.from({ length: 3000 }, () => ({ filename: 'docs/readme.md' }))),
    };
    await expect(
      runGateStep('mobile-ota-preview.yml', 'gate', 'decide', client, dispatchOn('refs/heads/main')),
    ).rejects.toThrow('complete changed-file listing limit');
  });

  it('only lets publish and announce run on action=publish', () => {
    const workflow = parse(readFileSync(resolve(WORKFLOW_DIR, 'mobile-ota-preview.yml'), 'utf8')) as Workflow;
    for (const job of ['publish', 'announce', 'reset', 'notify']) {
      expect(workflow.jobs?.[job]?.if, job).toContain("needs.gate.outputs.action == 'publish'");
    }
    expect(workflow.jobs?.handoff?.if).toBe("needs.gate.outputs.action == 'handoff'");
  });
});

describe('db-migration-renumber gate', () => {
  const makeGithub = (headRef = 'feature', rules: () => Promise<{ data: unknown }> = async () => ({ data: [] })) => ({
    request: vi.fn(rules),
    rest: {
      pulls: {
        get: vi.fn(async () => ({
          data: {
            state: 'open',
            head: { sha: headSha, ref: headRef, repo: { full_name: 'boardsesh/boardsesh' } },
            base: { ref: 'main' },
            labels: [],
          },
        })),
      },
    },
  });
  const dispatchOn = (ref: string) => ({
    ref,
    repo,
    payload: { inputs: { pr: '42' }, repository: { default_branch: 'main' } },
  });
  const sandbox = 'refs/heads/ci-sandbox/db-renumber/pr-42/77';

  it.each(['refs/heads/main', 'refs/heads/feature', 'refs/heads/ci-sandbox/db-renumber/pr-4/1'])(
    'hands a vetted PR off from %s without running it',
    async (ref) => {
      const outputs = await runGateStep('db-migration-renumber.yml', 'gate', 'decide', makeGithub(), dispatchOn(ref));
      expect(outputs.get('run')).toBe('false');
      expect(outputs.get('handoff')).toBe('true');
    },
  );

  it('runs on its own sandbox branch', async () => {
    const outputs = await runGateStep('db-migration-renumber.yml', 'gate', 'decide', makeGithub(), dispatchOn(sandbox));
    expect(outputs.get('run')).toBe('true');
    expect(outputs.get('handoff')).toBe('false');
  });

  it.each([
    ['a release branch head', makeGithub('release/next')],
    ['a ruleset-protected head', makeGithub('feature', async () => ({ data: [{ type: 'non_fast_forward' }] }))],
  ])('never touches %s', async (_label, github) => {
    for (const ref of ['refs/heads/main', sandbox]) {
      const outputs = await runGateStep('db-migration-renumber.yml', 'gate', 'decide', github, dispatchOn(ref));
      expect(outputs.get('run')).toBe('false');
      expect(outputs.get('handoff')).toBe('false');
    }
  });

  it('stops when the head branch rules cannot be read', async () => {
    const github = makeGithub('feature', async () => {
      throw Object.assign(new Error('boom'), { status: 502 });
    });
    await expect(
      runGateStep('db-migration-renumber.yml', 'gate', 'decide', github, dispatchOn(sandbox)),
    ).rejects.toThrow(/Could not read the rules/);
  });
});

// A branch created with GITHUB_TOKEN starts no `on: push` / `on: create` runs, so a
// sandbox branch never wakes another workflow. An App token would.
describe('sandbox handoff token', () => {
  it.each([
    ['mobile-ota-preview.yml', 'handoff'],
    ['db-migration-renumber.yml', 'handoff'],
    ['mobile-ota-preview.yml', 'sandbox-cleanup'],
    ['db-migration-renumber.yml', 'sandbox-cleanup'],
  ])('%s %s creates and deletes branches with GITHUB_TOKEN only', (file, jobName) => {
    const workflow = parse(readFileSync(resolve(WORKFLOW_DIR, file), 'utf8')) as Workflow;
    const job = workflow.jobs?.[jobName];
    expect(job, `${file} ${jobName}`).toBeDefined();
    for (const step of job?.steps ?? []) {
      expect(step.uses ?? '').not.toContain('create-github-app-token');
      expect(step.with?.['github-token']).toBeUndefined();
      expect(step.with?.token).toBeUndefined();
    }
    expect(JSON.stringify(job)).not.toMatch(/secrets\./);
  });

  it('runs the helper with the github client github-script hands it', () => {
    const helper = readFileSync(resolve(import.meta.dirname, '../lib/ci-sandbox.cjs'), 'utf8');
    expect(helper).not.toMatch(/new Octokit|getOctokit|process\.env\.[A-Z_]*TOKEN/);
  });
});

describe('.claude/setup.sh', () => {
  it('exits before installing anything in GitHub Actions', () => {
    const setup = readFileSync(resolve(import.meta.dirname, '../../.claude/setup.sh'), 'utf8');
    const guard = setup.indexOf('if [ "${GITHUB_ACTIONS:-}" = "true" ]; then');
    expect(guard).toBeGreaterThan(-1);
    expect(setup.slice(guard).split('\n').slice(0, 4).join('\n')).toContain('exit 0');
    expect(guard).toBeLessThan(setup.indexOf('\nvp install'));
  });
});

describe('public page startup immutable revision gate', () => {
  const workflow = parse(readFileSync(resolve(WORKFLOW_DIR, 'public-page-startup.yml'), 'utf8')) as Workflow;
  const job = workflow.jobs!.compare;
  const gate = job.steps!.find((step) => step.name === 'Validate immutable revisions')!;
  const baseline = 'a'.repeat(40);
  const candidate = 'b'.repeat(40);
  const workflowSha = 'c'.repeat(40);
  const execute = (environment: Record<string, string> = {}) => {
    // Execute the actual inline workflow body. gh alone is mocked: it records
    // the immutable compare endpoint and returns independently selected results.
    const mockGh = [
      'gh() {',
      '  printf "called:%s\\n" "$4" >&2',
      '  case "$4" in',
      '    "repos/boardsesh/boardsesh/compare/$BASELINE_SHA...$WORKFLOW_SHA") status=$BASELINE_STATUS ;;',
      '    "repos/boardsesh/boardsesh/compare/$CANDIDATE_SHA...$WORKFLOW_SHA") status=$CANDIDATE_STATUS ;;',
      '    *) return 90 ;;',
      '  esac',
      '  if [[ "$status" == api-error ]]; then return 23; fi',
      '  printf "%s\\n" "$status"',
      '}',
    ].join('\n');
    return spawnSync('bash', ['-c', `${mockGh}\n${gate.run}`], {
      encoding: 'utf8',
      env: {
        ...process.env,
        BASELINE_SHA: baseline,
        CANDIDATE_SHA: candidate,
        WORKFLOW_SHA: workflowSha,
        GH_REPO: 'boardsesh/boardsesh',
        EVENT_NAME: 'workflow_dispatch',
        BASELINE_STATUS: 'ahead',
        CANDIDATE_STATUS: 'ahead',
        ...environment,
      },
    });
  };
  it('runs trusted validation before either computed checkout with a step-scoped token', () => {
    const gateIndex = job.steps!.indexOf(gate);
    const checkoutIndexes = job.steps!.flatMap((step, index) => (isCheckout(step) ? [index] : []));
    expect(checkoutIndexes).toHaveLength(2);
    expect(checkoutIndexes.every((index) => index > gateIndex)).toBe(true);
    expect(gate).toMatchObject({
      env: { GH_TOKEN: '${{ github.token }}', WORKFLOW_SHA: '${{ github.workflow_sha }}' },
    });
    expect(job.if).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(workflow.jobs!.compare).toMatchObject({
      env: {
        BASELINE_SHA: '${{ inputs.baseline_sha || github.event.pull_request.base.sha }}',
        CANDIDATE_SHA: '${{ inputs.candidate_sha || github.event.pull_request.head.sha }}',
      },
    });
  });
  it.each(['ahead', 'identical'])('accepts only ancestor or equal comparisons: %s', (status) => {
    const result = execute({ BASELINE_STATUS: status, CANDIDATE_STATUS: status });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain(`compare/${baseline}...${workflowSha}`);
    expect(result.stderr).toContain(`compare/${candidate}...${workflowSha}`);
  });
  it.each(['BASELINE_SHA', 'CANDIDATE_SHA'])('accepts the exact workflow commit for %s', (key) => {
    const result = execute({
      [key]: workflowSha,
      [key === 'BASELINE_SHA' ? 'BASELINE_STATUS' : 'CANDIDATE_STATUS']: 'identical',
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain(`compare/${workflowSha}...${workflowSha}`);
  });
  it.each(['BASELINE_STATUS', 'CANDIDATE_STATUS'])('fails closed for every untrusted %s result', (key) => {
    for (const status of ['behind', 'diverged', 'api-error', '']) expect(execute({ [key]: status }).status).not.toBe(0);
  });
  it.each(['BASELINE_SHA', 'CANDIDATE_SHA'])('rejects invalid %s before any API call', (key) => {
    for (const sha of ['main', 'a'.repeat(39), 'A'.repeat(40), 'b'.repeat(41), '$(touch /tmp/should-never-run)']) {
      const result = execute({ [key]: sha });
      expect(result.status).not.toBe(0);
      expect(result.stderr).not.toContain('called:');
    }
  });
  it('keeps a same-repository pull_request on its pinned event SHAs without an API call', () => {
    const result = execute({ EVENT_NAME: 'pull_request', BASELINE_STATUS: 'api-error', CANDIDATE_STATUS: 'api-error' });
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('called:');
  });
});
