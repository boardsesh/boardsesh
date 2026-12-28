/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  'runs-on': string;
  steps: Step[];
  environment?: string;
  needs?: string[];
  if?: string;
};
type Workflow = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
};
const workflow = parse(readFileSync('.github/workflows/mobile-offline-write-qa.yml', 'utf8')) as Workflow;
const wrapper = readFileSync('scripts/ci-offline-write-qa.sh', 'utf8');

describe('native offline write QA delivery contract', () => {
  it('runs nightly and on demand only', () => {
    expect(workflow.on).toEqual({ workflow_dispatch: null, schedule: [{ cron: '13 17 * * *' }] });
  });

  it('reports both results in one Discord alert only when a nightly platform fails', () => {
    const notify = workflow.jobs['notify-nightly'];
    expect(notify.needs).toEqual(['android', 'ios']);
    expect(notify.if).toBe(
      "${{ always() && github.event_name == 'schedule' && (needs.android.result == 'failure' || needs.ios.result == 'failure') }}",
    );
    expect(notify.environment).toBe('Production');
    expect(notify.steps).toHaveLength(1);
    const [post] = notify.steps;
    expect(post.uses).toBeUndefined();
    expect(post.env).toMatchObject({
      DISCORD_DEPLOY_WEBHOOK: '${{ secrets.DISCORD_DEPLOY_WEBHOOK }}',
      ANDROID_RESULT: '${{ needs.android.result }}',
      IOS_RESULT: '${{ needs.ios.result }}',
      RUN_URL: '${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}',
    });
    expect(post.run).toContain('allowed_mentions: {parse: []}');
  });

  it('runs real native checks without a production environment or write token', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.jobs.ios['runs-on']).toBe('xcode-27');
    for (const job of [workflow.jobs.android, workflow.jobs.ios]) {
      expect(job.environment).toBeUndefined();
      expect(JSON.stringify(job)).not.toContain('DISCORD_DEPLOY_WEBHOOK');
    }
    expect(wrapper).toContain('export EXPO_PUBLIC_OFFLINE_WRITE_QA=1');
    expect(wrapper).toContain('export EXPO_PUBLIC_OFFLINE_WRITE_QA_CONTROL_PORT=');
    expect(wrapper).toContain('export EXPO_PUBLIC_OFFLINE_WRITE_QA_SESSION_ID');
    expect(wrapper.indexOf('export EXPO_PUBLIC_OFFLINE_WRITE_QA_SESSION_ID')).toBeLessThan(
      wrapper.indexOf('vp run dev:mobile'),
    );
    expect(wrapper).toContain('unset EXPO_PUBLIC_SCREENSHOT_MODE EXPO_PUBLIC_STORY_MODE');
  });

  it('requires fresh native Android inputs and validates the iOS cache identity', () => {
    const androidCommands = workflow.jobs.android.steps.map((step) => step.run ?? '').join('\n');
    expect(androidCommands).toContain('vp run mobile:android-apk -- --require-fresh');
    const iosCommands = workflow.jobs.ios.steps.map((step) => step.run ?? '').join('\n');
    expect(iosCommands).toContain('ios-screenshot-app-cache.ts validate');
    expect(iosCommands).toContain('--minimum-sdk 27.1');
    expect(iosCommands).toContain('xcrun simctl create');
    expect(iosCommands).not.toContain('simctl erase');
  });

  it('partitions simulator app caches by the baked Metro port without altering the validated identity', () => {
    const cacheSteps = workflow.jobs.ios.steps.filter((step) => step.uses?.startsWith('actions/cache/'));
    expect(cacheSteps.map((step) => step.with?.key)).toEqual([
      'offline-write-${{ env.BOARDSESH_METRO_PORT }}-${{ steps.appkey.outputs.key }}',
      'offline-write-${{ env.BOARDSESH_METRO_PORT }}-${{ steps.appkey.outputs.key }}',
    ]);
  });

  it('writes QA notes before Metro and never clears app storage', () => {
    expect(wrapper).toContain('cat > "$output_dir/qa-notes.md"');
    expect(wrapper.indexOf('cat > "$output_dir/qa-notes.md"')).toBeLessThan(wrapper.indexOf('vp run dev:mobile'));
    expect(wrapper).toContain('--qa-notes-file "$output_dir/qa-notes.md"');
    expect(wrapper).toContain('[dev:mobile] QA notes:');
    expect(wrapper).toContain('vp exec tsx scripts/mobile-offline-write-qa.ts');
    expect(wrapper).not.toMatch(/pm clear|uninstall|simctl erase/);
  });

  it('preserves receipts on green and red jobs', () => {
    for (const platform of ['android', 'ios']) {
      const uploads = workflow.jobs[platform].steps.filter((step) => step.uses === 'actions/upload-artifact@v4');
      expect(uploads).toHaveLength(1);
      expect(uploads[0].if).toBe('always()');
      expect(uploads[0].with).toMatchObject({
        path: `.boardsesh/offline-write-qa/${platform}/**`,
        'retention-days': 30,
      });
    }
  });
});
