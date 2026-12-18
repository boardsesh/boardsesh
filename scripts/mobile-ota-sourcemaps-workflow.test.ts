import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { buildEasUpdateArgs, buildSelfHostedEoasArgs } from './mobile-publish';
import { readRepositoryFile, workflowStep } from './__tests__/helpers/ota-sourcemap-workflow';
describe('self-hosted OTA publisher and workflow contracts', () => {
  it('blocks both publishes on failed preflight and limits preflight to supported platforms', () => {
    const workflow = parse(readRepositoryFile('.github/workflows/mobile-ota-production.yml')) as {
      jobs: { publish: { steps: { id?: string; if?: string }[] } };
    };
    const evaluateCondition = (
      stepId: string,
      preflightOutcome: string,
      inputPlatform = 'all',
      publishContext: {
        unlockOutcome?: string;
        stageForProductionDeploy?: boolean;
        baselineOutcome?: string;
      } = {},
    ) => {
      const step = workflow.jobs.publish.steps.find((candidate) => candidate.id === stepId);
      expect(step?.if).toBeDefined();
      return runInNewContext(
        step?.if ?? 'false',
        {
          always: () => true,
          steps: {
            gate: { outputs: { configured: 'true' } },
            generate: { outcome: 'success' },
            baseline: { outcome: publishContext.baselineOutcome ?? 'success' },
            unlock: { outcome: publishContext.unlockOutcome ?? 'success' },
            expect: { outputs: { mismatch: 'false' } },
            sentry_uploader: { outcome: preflightOutcome },
          },
          inputs: { stage_for_production_deploy: publishContext.stageForProductionDeploy ?? false },
          env: { INPUT_PLATFORM: inputPlatform },
        },
        { timeout: 100 },
      ) as boolean;
    };
    for (const outcome of ['failure', 'skipped']) {
      expect(evaluateCondition('publish_ios', outcome)).toBe(false);
      expect(evaluateCondition('publish_android', outcome)).toBe(false);
    }
    expect(evaluateCondition('publish_ios', 'success')).toBe(true);
    expect(evaluateCondition('publish_android', 'success')).toBe(true);
    expect(evaluateCondition('sentry_uploader', 'skipped', 'invalid')).toBe(false);
    expect(evaluateCondition('sentry_uploader', 'skipped', 'ios')).toBe(true);
    expect(evaluateCondition('sentry_uploader', 'skipped', 'android')).toBe(true);
    for (const stepId of ['sentry_uploader', 'publish_ios', 'publish_android']) {
      for (const unlockOutcome of ['failure', 'skipped', 'cancelled', '']) {
        expect(
          evaluateCondition(stepId, 'success', 'all', { unlockOutcome }),
          `${stepId} must refuse direct publication after unlock ${unlockOutcome || 'missing'}`,
        ).toBe(false);
      }
      expect(
        evaluateCondition(stepId, 'success', 'all', {
          stageForProductionDeploy: true,
          unlockOutcome: 'skipped',
        }),
        `${stepId} must allow staging without production unlock`,
      ).toBe(true);
      expect(
        evaluateCondition(stepId, 'success', 'all', {
          stageForProductionDeploy: true,
          unlockOutcome: 'skipped',
          baselineOutcome: 'failure',
        }),
        `${stepId} must refuse staging without a captured baseline`,
      ).toBe(false);
    }
  });

  it('retains production EOAS source maps without adding export work to either preview path', () => {
    const productionArgs = buildSelfHostedEoasArgs('production', 'ios', 'source-map contract');
    const selfHostedPreviewArgs = buildSelfHostedEoasArgs('pr-4134', 'ios', 'preview contract');
    const easArgs = buildEasUpdateArgs('preview', 'preview contract', 'ios');

    expect(productionArgs.filter((argument) => argument === '--dumpSourcemap')).toEqual(['--dumpSourcemap']);
    expect(
      productionArgs.slice(productionArgs.indexOf('--outputDir'), productionArgs.indexOf('--outputDir') + 2),
    ).toEqual(['--outputDir', 'dist']);
    expect(selfHostedPreviewArgs).not.toContain('--dumpSourcemap');
    expect(selfHostedPreviewArgs).not.toContain('--outputDir');
    expect(easArgs).not.toContain('--dumpSourcemap');
    expect(easArgs).not.toContain('--outputDir');
  });

  it('verifies each accepted receipt offline before the next export cleans dist', () => {
    const workflow = readRepositoryFile('.github/workflows/mobile-ota-production.yml');
    const orderedSteps = [
      'Validate Sentry uploader support before publishing',
      'Publish iOS OTA',
      'Verify iOS OTA source map receipt',
      'Publish Android OTA',
      'Verify Android OTA source map receipt',
      'Push changelog to main',
      'Notify deployments channel',
      'OTA health check (non-blocking)',
      'Notify OTA health to Discord',
      'Warn about invalid OTA source map receipts',
      'Require valid OTA source map receipts',
      'Notify deployments channel of failure',
    ];
    const positions = orderedSteps.map((stepName) => workflow.indexOf(`- name: ${stepName}`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));

    const preflight = workflowStep(workflow, 'Validate Sentry uploader support before publishing');
    expect(preflight).toContain('resolveInstalledSentryUploader("packages/mobile")');
    expect(preflight).not.toContain('SENTRY_AUTH_TOKEN');
    expect(preflight).not.toContain('continue-on-error');
    for (const platform of ['ios', 'android']) {
      expect(preflight).not.toContain('train_guard');
      expect(preflight).toContain(`env.INPUT_PLATFORM == '${platform}'`);
      expect(workflowStep(workflow, `Publish ${platform === 'ios' ? 'iOS' : 'Android'} OTA`)).toContain(
        "steps.sentry_uploader.outcome == 'success'",
      );
    }

    for (const stepName of ['Verify iOS OTA source map receipt', 'Verify Android OTA source map receipt']) {
      const step = workflowStep(workflow, stepName);
      expect(step).toContain('continue-on-error: true');
      expect(step).not.toContain('SENTRY_AUTH_TOKEN');
      const platform = stepName.includes('iOS') ? 'ios' : 'android';
      expect(step).toContain(
        `scripts/mobile-upload-sourcemaps.ts --verify-receipt "$OTA_BRANCH" --platform ${platform}`,
      );
    }
    expect(workflow).not.toContain('vp run mobile:upload-sourcemaps');
    expect((workflow.match(/^\s+SENTRY_AUTH_TOKEN:/gm) ?? []).length).toBe(2);
    for (const gateStepName of [
      'Warn about invalid OTA source map receipts',
      'Require valid OTA source map receipts',
    ]) {
      const sourceMapGate = workflowStep(workflow, gateStepName);
      for (const platform of ['ios', 'android']) {
        expect(sourceMapGate).toContain(`steps.publish_${platform}.outcome == 'success'`);
        expect(sourceMapGate).toContain(`steps.verify_sourcemaps_${platform}.outcome != 'success'`);
      }
    }
    const failureNotification = workflowStep(workflow, 'Notify deployments channel of failure');
    expect(failureNotification).toContain('Production OTA workflow failed');
    expect(failureNotification).not.toContain('Production OTA publish failed');
    expect(failureNotification).toContain('IOS_MAP_OUTCOME: ${{ steps.verify_sourcemaps_ios.outcome }}');
    expect(failureNotification).toContain('ANDROID_MAP_OUTCOME: ${{ steps.verify_sourcemaps_android.outcome }}');
    expect(failureNotification).toContain('iOS publish: %s · map receipt: %s');
    expect(failureNotification).toContain('Android publish: %s · map receipt: %s');
    expect(workflowStep(workflow, 'Warn about invalid OTA source map receipts')).not.toContain(
      'DISCORD_DEPLOY_WEBHOOK',
    );
  });

  it('overlays trusted tooling before authoritative backport verification and never uploads on dry-run', () => {
    const workflow = readRepositoryFile('.github/workflows/mobile-ota-backport.yml');
    const orderedSteps = [
      'Snapshot trusted OTA publish tooling',
      'Locate the release anchor and prepare the hotfix tree',
      'Overlay trusted OTA publish tooling',
      'Validate anchored Sentry uploader support',
      'Resolve fingerprint and verify it matches the approved anchor',
      'Publish OTA to the approved release',
      'Verify backport OTA source map receipt',
      'Warn about an invalid backport source map receipt',
      'Require a valid backport source map receipt',
    ];
    const positions = orderedSteps.map((stepName) => workflow.indexOf(`- name: ${stepName}`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));

    const snapshotStep = workflowStep(workflow, 'Snapshot trusted OTA publish tooling');
    expect(snapshotStep).toContain('git show "$GITHUB_SHA:$source_path"');
    expect(snapshotStep).toContain('scripts/mobile-publish.ts');
    expect(snapshotStep).toContain('scripts/lib/eoas.ts');
    expect(snapshotStep).toContain('scripts/lib/mobile-publish-retry.ts');
    expect(snapshotStep).toContain('scripts/lib/ota-branch-probe.ts');
    expect(snapshotStep).toContain('scripts/mobile-upload-sourcemaps.ts');
    const trustedPublisher = readRepositoryFile('scripts/mobile-publish.ts');
    expect(trustedPublisher).toContain("'vp exec'");
    expect(trustedPublisher).toContain("spawnSync('vp', ['exec', 'expo', '--version']");
    expect(trustedPublisher).not.toContain("'pnpm exec'");
    expect(trustedPublisher).not.toContain("spawnSync('pnpm'");
    const overlayStep = workflowStep(workflow, 'Overlay trusted OTA publish tooling');
    for (const helper of ['scripts/lib/ota-archive.ts', 'scripts/lib/mobile-sourcemap-artifacts.ts']) {
      expect(snapshotStep).toContain(helper);
      expect(overlayStep).toContain(`cp "$tooling_root/${helper}" ${helper}`);
      expect(overlayStep.split('\n').find((line) => line.trim().startsWith('git add '))).toContain(helper);
    }
    expect(overlayStep).toContain(
      'cp "$tooling_root/scripts/lib/mobile-publish-retry.ts" scripts/lib/mobile-publish-retry.ts',
    );
    expect(overlayStep).toContain('cp "$tooling_root/scripts/lib/ota-branch-probe.ts" scripts/lib/ota-branch-probe.ts');
    expect(overlayStep).toContain(
      'git add scripts/mobile-publish.ts scripts/lib/eoas.ts scripts/lib/mobile-publish-retry.ts',
    );
    const overlayCommitGuardPosition = overlayStep.indexOf('if ! git diff --cached --quiet; then');
    const overlayNamePosition = overlayStep.indexOf('git config user.name "github-actions[bot]"');
    const overlayEmailPosition = overlayStep.indexOf(
      'git config user.email "github-actions[bot]@users.noreply.github.com"',
    );
    const overlayCommitPosition = overlayStep.indexOf('git commit -m "chore(ota): overlay trusted publish tooling"');
    expect(overlayCommitGuardPosition).toBeGreaterThanOrEqual(0);
    expect(overlayNamePosition).toBeGreaterThan(overlayCommitGuardPosition);
    expect(overlayEmailPosition).toBeGreaterThan(overlayCommitGuardPosition);
    expect(overlayNamePosition).toBeLessThan(overlayCommitPosition);
    expect(overlayEmailPosition).toBeLessThan(overlayCommitPosition);
    expect(overlayStep).toContain('git status --porcelain');
    expect(workflowStep(workflow, 'Snapshot trusted OTA publish tooling')).toContain(
      "Could not snapshot trusted OTA tooling file '$source_path'",
    );
    const anchoredPreflight = workflowStep(workflow, 'Validate anchored Sentry uploader support');
    expect(anchoredPreflight).toContain('resolveInstalledSentryUploader("packages/mobile")');
    expect(anchoredPreflight).not.toContain('7.11.0');
    expect(anchoredPreflight).not.toContain('SENTRY_AUTH_TOKEN');

    const verification = workflowStep(workflow, 'Verify backport OTA source map receipt');
    expect(verification).toContain("!inputs.dry_run && steps.publish.outcome == 'success'");
    expect(verification).toContain('continue-on-error: true');
    expect(verification).not.toContain('SENTRY_AUTH_TOKEN');
    expect(verification).toContain(
      'run: node --import tsx scripts/mobile-upload-sourcemaps.ts --verify-receipt production --platform "$PLATFORM"',
    );
    expect((workflow.match(/^\s+SENTRY_AUTH_TOKEN:/gm) ?? []).length).toBe(1);
    const backportGate = workflowStep(workflow, 'Require a valid backport source map receipt');
    expect(backportGate).toContain('!inputs.dry_run');
    expect(backportGate).toContain("steps.publish.outcome == 'success'");
    expect(backportGate).toContain("steps.verify_sourcemaps.outcome != 'success'");
  });

  it('keeps the Sentry token and uploads out of PR preview execution', () => {
    const previewWorkflow = readRepositoryFile('.github/workflows/mobile-ota-preview.yml');
    const previewPublisher = readRepositoryFile('scripts/mobile-ota-preview-candidates.ts');
    expect(workflowStep(previewWorkflow, 'Publish compatible preview runtime variants')).toContain(
      'tooling/scripts/mobile-ota-preview-candidates.ts publish',
    );
    expect(previewPublisher).toContain("['run', 'mobile:publish'");
    expect(previewPublisher).not.toContain('mobile:upload-sourcemaps');
    expect(previewPublisher).not.toContain('mobile-upload-sourcemaps.ts');
    expect(previewWorkflow).not.toContain('mobile:upload-sourcemaps');
    expect(previewWorkflow).not.toContain('mobile-upload-sourcemaps.ts');
    expect(previewWorkflow).not.toMatch(/^\s+SENTRY_AUTH_TOKEN:/gm);
  });
});
