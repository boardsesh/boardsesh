/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type WorkflowStep = {
  id?: string;
  if?: string;
  run?: string;
  with?: Record<string, string>;
  'continue-on-error'?: boolean | string;
};
type WorkflowJob = {
  outputs?: Record<string, string>;
  if?: string;
  needs?: string | string[];
  steps?: WorkflowStep[];
  'continue-on-error'?: boolean | string;
};
type Workflow = { jobs: Record<string, WorkflowJob> };

const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
const changes = workflow.jobs.changes;
const guards = workflow.jobs.guards;
const filter = changes.steps?.find((step) => step.id === 'filter');
const patterns = (parse(filter?.with?.filters ?? '') as Record<string, string[]>).screenshotCjk ?? [];
const screenshotStep = guards.steps?.find((step) => step.id === 'screenshot-cjk');

function conditionExpression(condition?: string): string {
  return (condition ?? '').replace(/\s+/g, '');
}

function selectsScreenshotCjk(changedPaths: readonly string[]): boolean {
  return changedPaths.some((path) => patterns.some((pattern) => matchesGlob(path, pattern)));
}

describe('filesystem-backed Chinese screenshot font CI coverage', () => {
  it.each([
    ['Regular binary alone', ['app-stores/presentation/fonts/NotoSansSC-Regular.ttf']],
    ['Bold binary alone', ['app-stores/presentation/fonts/NotoSansSC-Bold.ttf']],
    ['font catalogue alone', ['app-stores/presentation/fonts/fonts.conf']],
    ['Chinese captions alone', ['app-stores/presentation/zh-CN.json']],
    ['pinned subset generator alone', ['scripts/subset-screenshot-cjk-font.py']],
    ['coverage spec alone', ['scripts/__tests__/screenshot-cjk-font.test.ts']],
    ['selection contract alone', ['scripts/__tests__/ci-screenshot-cjk-workflow.test.ts']],
  ])('selects coverage for %s', (_description, changedPaths) => {
    // These paths are read at runtime, outside Vitest's --changed import graph.
    expect(selectsScreenshotCjk(changedPaths)).toBe(true);
  });

  it.each([
    ['application screen', ['packages/mobile/app/index.tsx']],
    ['unrelated store listing', ['fastlane/metadata/en-US/description.txt']],
    ['another caption locale', ['app-stores/presentation/fr.json']],
    ['another Python tool', ['scripts/unrelated.py']],
  ])('keeps the extra coverage narrow for %s', (_description, changedPaths) => {
    expect(selectsScreenshotCjk(changedPaths)).toBe(false);
  });

  it('connects the path filter to the step and includes workflow edits and non-PR runs', () => {
    expect(conditionExpression(changes.outputs?.screenshotCjk)).toBe(
      "${{github.event_name!='pull_request'&&'true'||steps.filter.outputs.screenshotCjk}}",
    );
    const allFilters = parse(filter?.with?.filters ?? '') as Record<string, string[]>;
    expect(allFilters.rootCi).toContain('.github/workflows/ci.yml');
    expect(conditionExpression(screenshotStep?.if)).toBe(
      "${{!cancelled()&&steps.install.outcome=='success'&&(needs.changes.outputs.screenshotCjk=='true'||needs.changes.outputs.rootCi=='true')}}",
    );
  });

  it('runs the unchanged glyph/compositor suite and this contract without changed-file filtering or a waiver', () => {
    expect(screenshotStep?.run?.trim().split(/\s+/)).toEqual([
      'vp',
      'test',
      'run',
      '--project',
      'scripts',
      'scripts/__tests__/screenshot-cjk-font.test.ts',
      'scripts/__tests__/ci-screenshot-cjk-workflow.test.ts',
      '--reporter=agent',
    ]);
    expect(screenshotStep?.['continue-on-error'] ?? false).toBe(false);
  });

  it('keeps failures in the existing required guard job and summary', () => {
    expect(conditionExpression(guards.if)).toBe('${{!cancelled()}}');
    expect(guards['continue-on-error'] ?? false).toBe(false);
    const rollupNeeds = workflow.jobs['ci-status'].needs;
    expect(Array.isArray(rollupNeeds) ? rollupNeeds : [rollupNeeds]).toContain('guards');
    const summary = guards.steps?.find((step) => step.run?.includes('select(.value.outcome == "failure")'));
    expect(summary?.run).toContain('exit 1');
  });
});
