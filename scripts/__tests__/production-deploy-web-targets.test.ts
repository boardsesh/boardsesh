/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const WORKFLOW_PATH = '.github/workflows/production-deploy.yml';
const DOCKERFILE_PATH = 'Dockerfile.web';
const workflowSource = readFileSync(WORKFLOW_PATH, 'utf8');
const dockerfileSource = readFileSync(DOCKERFILE_PATH, 'utf8');

/**
 * Return one YAML mapping entry by exact key and indentation. Copied from
 * ci-docker-web-workflow.test.ts as that file instructs: the repo declares no
 * YAML parser, and a CI contract test is not worth the dependency churn.
 */
function mappingEntry(source: string, key: string, indentation: number): string {
  const lines = source.split('\n');
  const prefix = `${' '.repeat(indentation)}${key}:`;
  const startIndex = lines.findIndex((line) => line.startsWith(prefix));
  if (startIndex < 0) {
    throw new Error(`missing ${key} mapping at indentation ${indentation}`);
  }

  let endIndex = lines.length;
  for (let lineIndex = startIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue;
    }
    const lineIndentation = line.length - line.trimStart().length;
    if (lineIndentation <= indentation) {
      endIndex = lineIndex;
      break;
    }
  }

  return lines.slice(startIndex, endIndex).join('\n');
}

/** Strip `#` comment lines so a job's rationale can never satisfy an assertion. */
function withoutComments(source: string): string {
  return source
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
}

/**
 * Every JOB-level `if:` in the workflow — the `if:` at indentation 4 under a job
 * key, plus its wrapped continuation lines. Step-level `if:` sits at 8 and is
 * deliberately excluded: the whole point of the distinction is that only the
 * job-level one is evaluated before an environment is attached.
 */
function jobLevelIfBlocks(source: string): string[] {
  const lines = withoutComments(source).split('\n');
  const blocks: string[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (!/^ {4}if:/.test(lines[lineIndex])) {
      continue;
    }
    const block = [lines[lineIndex]];
    for (let nextIndex = lineIndex + 1; nextIndex < lines.length; nextIndex += 1) {
      const line = lines[nextIndex];
      if (!line.trim()) {
        continue;
      }
      const indentation = line.length - line.trimStart().length;
      if (indentation <= 4) {
        break;
      }
      block.push(line);
    }
    blocks.push(block.join('\n'));
  }

  return blocks;
}

/** One `- name: <name>` step out of a job block, comments stripped. */
function stepNamed(jobSource: string, name: string): string {
  const lines = withoutComments(jobSource).split('\n');
  const startIndex = lines.findIndex((line) => line.trimStart() === `- name: ${name}`);
  if (startIndex < 0) {
    throw new Error(`missing step "${name}"`);
  }

  const endIndex = lines.findIndex(
    (line, index) => index > startIndex && (/^ {6}- /.test(line) || (line.trim() !== '' && !line.startsWith('      '))),
  );
  return lines.slice(startIndex, endIndex < 0 ? lines.length : endIndex).join('\n');
}

function runBlock(stepSource: string): string {
  const lines = stepSource.split('\n');
  const runIndex = lines.findIndex((line) => line.trim() === 'run: |');
  if (runIndex < 0) {
    throw new Error('step has no multiline run block');
  }
  return lines.slice(runIndex + 1).join('\n');
}

describe('production-deploy browser schema gate', () => {
  const job = withoutComments(mappingEntry(workflowSource, 'deploy-app-web', 2));
  const condition = mappingEntry(job, 'if', 4)
    .replace(/^ {4}if: >-\s*/, '')
    .replace(/needs\.([a-z-]+)\./g, (_, name: string) => `needs[${JSON.stringify(name)}].`);

  it('waits on DB migration and backend deployment before publishing the browser bundle', () => {
    expect(mappingEntry(job, 'needs', 4)).toBe(
      '    needs: [detect-changes, sync-static-assets, prepare-app-web, migrate, deploy-production-backend]',
    );
  });

  it.each([
    ['app only', 'false', 'false', 'skipped', 'skipped', true],
    ['www and app only', 'true', 'false', 'success', 'skipped', true],
    ['backend and app deployed', 'false', 'true', 'success', 'success', true],
    ['backend build did not deploy', 'false', 'true', 'skipped', 'skipped', false],
    ['schema migration failed', 'false', 'true', 'failure', 'skipped', false],
    ['required www migration skipped', 'true', 'false', 'skipped', 'skipped', false],
    ['backend deployment skipped', 'false', 'true', 'success', 'skipped', false],
    ['backend deployment failed', 'false', 'true', 'success', 'failure', false],
    ['backend deployment cancelled', 'false', 'true', 'success', 'cancelled', false],
  ])('evaluates the browser publish gate for %s', (_, webChanged, backendChanged, migration, backend, expected) => {
    expect(
      runInNewContext(condition, {
        cancelled: () => false,
        needs: {
          'detect-changes': {
            result: 'success',
            outputs: { app_changed: 'true', web_changed: webChanged, backend_changed: backendChanged },
          },
          'sync-static-assets': { result: 'skipped' },
          migrate: { result: migration },
          'deploy-production-backend': { result: backend },
        },
        vars: { APP_WEB_DEPLOY_HOLD: '' },
      }),
    ).toBe(expected);
  });
});

describe('production-deploy web deploy targets', () => {
  const resolverJob = withoutComments(mappingEntry(workflowSource, 'resolve-web-targets', 2));
  const buildWebJob = withoutComments(mappingEntry(workflowSource, 'build-web', 2));
  const publishNextAssetsJob = withoutComments(mappingEntry(workflowSource, 'publish-next-assets', 2));
  const migrateJob = withoutComments(mappingEntry(workflowSource, 'migrate', 2));
  const deployWebRailwayJob = withoutComments(mappingEntry(workflowSource, 'deploy-web-railway', 2));
  const deployBackendJob = withoutComments(mappingEntry(workflowSource, 'deploy-production-backend', 2));
  const buildBackendJob = withoutComments(mappingEntry(workflowSource, 'build-backend', 2));

  it('never reads WEB_DEPLOY_TARGETS from a job-level if', () => {
    // The whole reason resolve-web-targets is a job. A job-level `if:` is
    // evaluated before the Production environment is attached, so `vars.` there
    // sees repository variables only — an environment-scoped WEB_DEPLOY_TARGETS
    // would silently read as empty, so an operator's deliberate `none` hold
    // would read as unset and the run would deploy anyway.
    for (const block of jobLevelIfBlocks(workflowSource)) {
      expect(block).not.toContain('vars.WEB_DEPLOY_TARGETS');
    }
    // And it is read in exactly one place: the resolver's step env.
    const occurrences = withoutComments(workflowSource).match(/vars\.WEB_DEPLOY_TARGETS/g) ?? [];
    expect(occurrences).toHaveLength(1);
    expect(resolverJob).toContain('WEB_DEPLOY_TARGETS: ${{ vars.WEB_DEPLOY_TARGETS }}');
  });

  it('resolves the targets inside the Production environment and publishes them', () => {
    expect(resolverJob).toContain('environment: Production');
    expect(resolverJob).toContain('run: node scripts/production-web-deploy-targets.mjs');
    expect(resolverJob).toContain('RAILWAY_WEB_SERVICE_ID: ${{ vars.RAILWAY_WEB_SERVICE_ID }}');
    expect(resolverJob).toContain('RAILWAY_WEB_ORIGIN: ${{ vars.RAILWAY_WEB_ORIGIN }}');
    for (const output of ['web_railway', 'web_targets', 'web_railway_service_id', 'web_railway_origin']) {
      expect(resolverJob).toContain(`${output}: \${{ steps.resolve.outputs.${output} }}`);
    }
  });

  it('reads raw web identity only in the resolver and independent held-image proof', () => {
    const uncommentedWorkflow = withoutComments(workflowSource);
    expect(uncommentedWorkflow.match(/vars\.RAILWAY_WEB_SERVICE_ID/g) ?? []).toHaveLength(2);
    expect(uncommentedWorkflow.match(/vars\.RAILWAY_WEB_ORIGIN/g) ?? []).toHaveLength(2);
    expect(deployWebRailwayJob).not.toContain('vars.RAILWAY_WEB_SERVICE_ID');
    expect(deployWebRailwayJob).not.toContain('vars.RAILWAY_WEB_ORIGIN');
    expect(deployWebRailwayJob).toContain(
      'service-id: ${{ needs.resolve-web-targets.outputs.web_railway_service_id }}',
    );
    expect(deployWebRailwayJob).toContain(
      'RAILWAY_WEB_ORIGIN: ${{ needs.resolve-web-targets.outputs.web_railway_origin }}',
    );
  });

  it('keeps no Vercel deployer, probe or credential', () => {
    // The scrub, pinned. `check-rollback` read Vercel's Instant Rollback state
    // and `deploy-web` ran `vercel deploy --prebuilt`; both are gone, and so is
    // the second `next build` that `vercel build --prod` cost build-web.
    // Re-adding any of it would restore a 3m46s duplicate build and a
    // credential this workflow no longer needs.
    const uncommented = withoutComments(workflowSource);
    expect(uncommented).not.toContain('check-rollback');
    expect(uncommented).not.toContain('deploy-web:');
    expect(uncommented).not.toMatch(/\bvercel\b/i);
    for (const secret of ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID']) {
      expect(uncommented, secret).not.toContain(secret);
    }
  });

  it('leaves the migrate gate exactly as it was', () => {
    // The image build lives inside build-web rather than in a sibling job
    // precisely so this gate keeps meaning what it meant. A parallel PR (#4849)
    // owns this job; if that lands first, reconcile deliberately.
    expect(migrateJob).toContain('needs: [detect-changes, build-web, build-backend, sync-static-assets]');
    expect(migrateJob).toContain("!(needs.build-web.result == 'skipped' && needs.build-backend.result == 'skipped')");
  });

  it('publishes the web image regardless of which deployer is selected', () => {
    // The image is the artifact: pushing it is free and reversible, and it is
    // what makes a later `railway redeploy` possible without a rebuild. Gating
    // it on a deploy target would also make merging deploy wiring a production
    // change instead of a no-op. Every one of these steps must be
    // unconditional.
    for (const stepName of [
      'Log in to GHCR',
      'Extract web image metadata',
      'Generate web Docker context',
      'Build and push web image',
      'Generate web artifact attestation',
    ]) {
      expect(stepNamed(buildWebJob, stepName), stepName).not.toContain('if:');
    }

    // The buildx setup is the one exception, and it is NOT a gate: it is split
    // into a self-hosted and a GitHub-hosted variant, exactly one of which runs.
    // `runner.environment` is the only thing either may branch on — a
    // WEB_DEPLOY_TARGETS or rollback condition creeping in here would silently
    // skip the whole image publish.
    const fleetSetup = stepNamed(buildWebJob, 'Set up Docker Buildx (persistent fleet builder)');
    const hostedSetup = stepNamed(buildWebJob, 'Set up Docker Buildx (GitHub-hosted)');
    expect(fleetSetup).toContain("if: runner.environment == 'self-hosted'");
    expect(hostedSetup).toContain("if: runner.environment == 'github-hosted'");
    for (const step of [fleetSetup, hostedSetup]) {
      expect(step).not.toContain('needs.');
      expect(step).not.toContain('vars.');
    }

    // And the build step must consume whichever one ran, or a fleet build would
    // silently use the default builder and lose every cache mount.
    expect(stepNamed(buildWebJob, 'Build and push web image')).toContain(
      'builder: ${{ steps.buildx-fleet.outputs.name || steps.buildx-hosted.outputs.name }}',
    );
  });

  it('builds the generated context, pushes it, and attests it', () => {
    expect(buildWebJob).toContain('run: node scripts/create-service-docker-context.mjs web');
    expect(buildWebJob).toContain('context: .docker-context/web');
    expect(buildWebJob).toContain('file: .docker-context/web/Dockerfile');
    expect(buildWebJob).toContain('push: true');
    expect(buildWebJob).toContain('attest-build-provenance');
    // Pushing to GHCR and attesting both need scopes the default token lacks.
    expect(buildWebJob).toContain('packages: write');
    expect(buildWebJob).toContain('attestations: write');
    expect(buildWebJob).toContain('id-token: write');
    // Downstream reads these to name the image it is deploying.
    expect(buildWebJob).toContain(
      'image: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ env.WEB_IMAGE_NAME }}',
    );
    expect(buildWebJob).toContain('digest: ${{ steps.build.outputs.digest }}');
  });

  it('bakes every production client value into the image', () => {
    // Each of these is inlined into the client bundle at build time, so this
    // list IS the production client config. NEXT_PUBLIC_POSTHOG_KEY went missing
    // from the Vercel build once and took all client analytics with it.
    for (const buildArg of [
      "NEXT_PUBLIC_WS_URL=${{ vars.NEXT_PUBLIC_WS_URL || 'wss://ws.boardsesh.com/graphql' }}",
      'BASE_URL=https://www.boardsesh.com',
      'BOARDSESH_WEB=1',
      'NEXT_PUBLIC_POSTHOG_KEY=${{ vars.NEXT_PUBLIC_POSTHOG_KEY }}',
      'NEXT_PUBLIC_STATIC_ASSET_BASE_URL=https://assets.boardsesh.com',
      'NEXT_PUBLIC_NEXT_ASSET_BASE_URL=',
      'NEXT_PUBLIC_RETAINED_NEXT_ASSETS=1',
      'NEXT_PUBLIC_APP_STORE_PROVIDER_ID=${{ vars.NEXT_PUBLIC_APP_STORE_PROVIDER_ID }}',
      'NEXT_PUBLIC_META_PIXEL_ID=${{ vars.NEXT_PUBLIC_META_PIXEL_ID }}',
      'NEXT_PUBLIC_REDDIT_PIXEL_ID=${{ vars.NEXT_PUBLIC_REDDIT_PIXEL_ID }}',
      'SENTRY_RELEASE=${{ github.sha }}',
      'BOARDSESH_BUILD_RELEASE=${{ github.sha }}',
    ]) {
      expect(buildWebJob, buildArg).toContain(buildArg);
    }
  });

  it('passes the Sentry token as a build secret, never a build-arg', () => {
    // An ARG's value is recorded in the image history, so `docker history` on a
    // published image would hand out the token.
    expect(mappingEntry(buildWebJob, 'secrets', 10)).toContain('SENTRY_AUTH_TOKEN=${{ secrets.SENTRY_AUTH_TOKEN }}');
    expect(mappingEntry(buildWebJob, 'build-args', 10)).not.toContain('SENTRY_AUTH_TOKEN');
    expect(dockerfileSource).not.toMatch(/^ARG SENTRY_AUTH_TOKEN$/m);
    expect(dockerfileSource).toContain('--mount=type=secret,id=SENTRY_AUTH_TOKEN');
  });

  it('declares every build-arg it passes in the Dockerfile builder stage', () => {
    // Docker silently IGNORES a build-arg the Dockerfile never declares — no
    // warning that fails a build, no missing-value error at runtime, just a
    // client bundle built without it. Derived from the workflow rather than
    // pinned, so a new build-arg is checked against reality.
    const buildArgsBlock = mappingEntry(buildWebJob, 'build-args', 10);
    const passedKeys = [...buildArgsBlock.matchAll(/^\s+([A-Z][A-Z0-9_]*)=/gm)].map(([, key]) => key);
    expect(passedKeys.length).toBeGreaterThan(3);

    const builderStage = dockerfileSource.slice(
      dockerfileSource.indexOf('AS builder'),
      dockerfileSource.indexOf('AS runner'),
    );
    const undeclared = passedKeys
      .filter((key) => key.startsWith('NEXT_PUBLIC_') || key === 'SENTRY_RELEASE' || key === 'BOARDSESH_BUILD_RELEASE')
      .filter((key) => !new RegExp(`^ARG ${key}$`, 'm').test(builderStage));

    expect(undeclared, `build-args with no ARG in ${DOCKERFILE_PATH}'s builder stage`).toEqual([]);
  });

  it('caches the image build to the registry, never to the Actions cache', () => {
    // The full contract — ref, mode, media types, ignore-error, no zstd — lives
    // in service-image-build-cache.test.ts, which asserts it identically for
    // web, backend and sync. Duplicating it here is how build-backend ended up
    // with only half the assertions build-web had. This keeps the one property
    // that belongs to THIS file: the web image build never silently falls back
    // to an Actions cache that cannot hit.
    expect(buildWebJob).not.toContain('type=gha');
    expect(buildBackendJob).not.toContain('type=gha');
  });

  it('gates the Railway web deploy behind every release gate', () => {
    expect(deployWebRailwayJob).toContain("needs.resolve-web-targets.outputs.web_railway == 'true'");
    // migrate especially: a web container that boots against an unmigrated DB is
    // the failure the whole gate chain exists to prevent.
    expect(deployWebRailwayJob).toContain('migrate');
    expect(deployWebRailwayJob).toContain("needs.migrate.result == 'success'");
    expect(deployWebRailwayJob).toContain("needs.build-web.result == 'success'");
    expect(mappingEntry(deployWebRailwayJob, 'needs', 4)).toContain('publish-next-assets');
    expect(deployWebRailwayJob).toContain("needs.publish-next-assets.result == 'success'");
    expect(deployWebRailwayJob).toContain('environment: Production');
  });

  it('publishes only static files from the exact built image, including held images', () => {
    expect(mappingEntry(publishNextAssetsJob, 'if', 4)).toContain("needs.build-web.result == 'success'");
    expect(publishNextAssetsJob).not.toContain('web_targets');
    expect(publishNextAssetsJob).toContain('WEB_DIGEST: ${{ needs.build-web.outputs.digest }}');
    const extract = runBlock(stepNamed(publishNextAssetsJob, 'Extract immutable Next assets from the built image'));
    expect(extract).toContain('docker create "$WEB_IMAGE@$WEB_DIGEST"');
    expect(extract).toContain(':/app/packages/web/.next/static/.');
    expect(extract).not.toContain('docker run');
    expect(extract).not.toContain('.next/server');
    expect(extract).not.toContain('.next/standalone');
    expect(publishNextAssetsJob).toContain('vp run upload:next-static-assets -- --directory');
    expect(publishNextAssetsJob).toContain("needs.deploy-cloudflare.result == 'success'");
  });

  it('promotes ready image tags only after assets validate and verifies the digest', () => {
    expect(buildWebJob).not.toContain('type=raw,value=production');
    expect(buildWebJob).not.toContain('type=raw,value=latest');
    const uploadIndex = publishNextAssetsJob.indexOf('vp run upload:next-static-assets');
    const promoteIndex = publishNextAssetsJob.indexOf('- name: Promote the verified web image');
    expect(uploadIndex).toBeGreaterThan(-1);
    expect(promoteIndex).toBeGreaterThan(uploadIndex);
    const promote = runBlock(stepNamed(publishNextAssetsJob, 'Promote the verified web image'));
    expect(promote).toContain('imagetools create --prefer-index=false');
    expect(promote).toContain('--tag "$WEB_IMAGE:production" --tag "$WEB_IMAGE:latest" "$WEB_IMAGE@$WEB_DIGEST"');
    expect(promote).toContain('"$ready_digest" != "$WEB_DIGEST"');
    expect(promote).toContain('--format \'{{printf "%s" .Manifest.Digest}}\'');
    expect(publishNextAssetsJob).toContain('packages: write');
  });

  it('serves Next assets on the document origin while retaining public images on the CDN', () => {
    expect(buildWebJob).toMatch(/^            NEXT_PUBLIC_NEXT_ASSET_BASE_URL=$/m);
    expect(buildWebJob).toContain('NEXT_PUBLIC_STATIC_ASSET_BASE_URL=https://assets.boardsesh.com');
    expect(buildWebJob).toContain('NEXT_PUBLIC_RETAINED_NEXT_ASSETS=1');
    const smoke = stepNamed(deployWebRailwayJob, 'Post-deploy smoke against the Railway web origin');
    expect(smoke).toContain('node scripts/current-next-assets-smoke.ts --base "$RAILWAY_WEB_ORIGIN"');
  });

  it('proves the live rollback deployment before aliases move, including held builds', () => {
    const proof = stepNamed(publishNextAssetsJob, 'Verify the live web rollback target supports retained assets');
    expect(proof).not.toMatch(/^\s+if:/m);
    expect(proof).toContain('RAILWAY_WEB_ORIGIN: ${{ vars.RAILWAY_WEB_ORIGIN }}');
    expect(proof).toContain('RAILWAY_SERVICE_ID: ${{ vars.RAILWAY_WEB_SERVICE_ID }}');
    expect(proof).toContain('EXPECTED_IMAGE: ${{ needs.build-web.outputs.image }}:production');
    expect(proof).toContain('RAILWAY_TOKEN: ${{ secrets.RAILWAY_TOKEN }}');
    expect(proof).toContain('node scripts/web-origin-compatibility.ts --base "$RAILWAY_WEB_ORIGIN"');
    expect(
      publishNextAssetsJob.indexOf('- name: Verify the live web rollback target supports retained assets'),
    ).toBeGreaterThan(publishNextAssetsJob.indexOf('- name: Publish and validate immutable Next assets'));
    expect(publishNextAssetsJob.indexOf('- name: Promote the verified web image')).toBeGreaterThan(
      publishNextAssetsJob.indexOf('- name: Verify the live web rollback target supports retained assets'),
    );
    expect(publishNextAssetsJob).toContain(
      'rollback_deployment_id: ${{ steps.retained-compatibility.outputs.verified_previous_deployment_id }}',
    );
    expect(publishNextAssetsJob).toContain(
      'rollback_release: ${{ steps.retained-compatibility.outputs.verified_previous_release }}',
    );
  });

  it('redeploys the Railway web service through the shared composite action', () => {
    expect(deployWebRailwayJob).toContain('uses: ./.github/actions/railway-redeploy');
    expect(deployWebRailwayJob).toContain(
      'service-id: ${{ needs.resolve-web-targets.outputs.web_railway_service_id }}',
    );
    expect(deployWebRailwayJob).toContain('railway-token: ${{ secrets.RAILWAY_TOKEN }}');
    expect(deployWebRailwayJob).toContain('service-label: web');
    expect(deployWebRailwayJob).toContain('expected-image: ${{ needs.build-web.outputs.image }}:production');
    expect(deployWebRailwayJob).toContain(
      'retained-assets-origin: ${{ needs.resolve-web-targets.outputs.web_railway_origin }}',
    );
    expect(deployWebRailwayJob).toContain(
      'expected-previous-deployment-id: ${{ needs.publish-next-assets.outputs.rollback_deployment_id }}',
    );
    expect(deployWebRailwayJob).toContain(
      'expected-previous-release: ${{ needs.publish-next-assets.outputs.rollback_release }}',
    );
    expect(deployBackendJob).not.toContain('retained-assets-origin:');
  });

  it('binds smoke to the exact release and restores a failed Railway-only deployment', () => {
    const railwaySmokeStep = stepNamed(deployWebRailwayJob, 'Post-deploy smoke against the Railway web origin');
    expect(railwaySmokeStep).toContain('node scripts/production-smoke.ts --base "$RAILWAY_WEB_ORIGIN"');
    expect(railwaySmokeStep).toContain('continue-on-error: true');
    expect(railwaySmokeStep).toContain("steps.railway-redeploy.outcome == 'success'");
    expect(deployWebRailwayJob).toContain(
      'SMOKE_EXPECTED_DEPLOYMENT_ID: ${{ steps.railway-redeploy.outputs.deployment_id }}',
    );
    expect(deployWebRailwayJob).toContain('SMOKE_EXPECTED_RELEASE: ${{ github.sha }}');
    expect(deployWebRailwayJob).toContain('uses: ./.github/actions/railway-rollback');
    expect(deployWebRailwayJob).toContain(
      'target-deployment-id: ${{ steps.railway-redeploy.outputs.previous_deployment_id }}',
    );
    expect(deployWebRailwayJob).toContain(
      'expected-current-deployment-id: ${{ steps.railway-redeploy.outputs.deployment_id }}',
    );
    const railwayRecoveryFailureStep = stepNamed(deployWebRailwayJob, 'Fail after Railway web smoke recovery');
    expect(railwayRecoveryFailureStep).toContain('ROLLBACK_OUTCOME: ${{ steps.railway-rollback.outcome }}');
    expect(railwayRecoveryFailureStep).toContain('if [ "$ROLLBACK_OUTCOME" = "success" ]');
    expect(railwayRecoveryFailureStep).toContain('RECOVERY_SMOKE_OUTCOME: ${{ steps.railway-recovery-smoke.outcome }}');
    expect(railwayRecoveryFailureStep).toContain('&& [ "$RECOVERY_SMOKE_OUTCOME" = "success" ]');
    expect(runBlock(railwayRecoveryFailureStep)).not.toContain('${{');
    expect(railwayRecoveryFailureStep).toContain('verified automatic rollback restored');
    expect(railwayRecoveryFailureStep).toContain('automatic recovery was not verified');
    expect(railwayRecoveryFailureStep).toContain('exit 1');
    expect(deployWebRailwayJob).toContain('Verify Railway web functionality after rollback');
    const recoverySmoke = stepNamed(deployWebRailwayJob, 'Verify Railway web functionality after rollback');
    expect(recoverySmoke).toContain(
      'SMOKE_EXPECTED_DEPLOYMENT_ID: ${{ steps.railway-rollback.outputs.rollback_deployment_id }}',
    );
    expect(recoverySmoke).toContain(
      'SMOKE_EXPECTED_RELEASE: ${{ needs.publish-next-assets.outputs.rollback_release }}',
    );
    expect(recoverySmoke).toContain('node scripts/production-smoke.ts --base "$RAILWAY_WEB_ORIGIN"');
    expect(recoverySmoke).toContain('node scripts/retained-next-assets-smoke.ts --base "$RAILWAY_WEB_ORIGIN"');
    expect(recoverySmoke).not.toContain('current-next-assets-smoke.ts');
  });

  it('keeps a single Railway promote path', () => {
    // A second inline copy is how the two services drift: one gets a poll fix,
    // the other keeps the bug.
    expect(deployBackendJob).toContain('uses: ./.github/actions/railway-redeploy');
    expect(deployBackendJob).not.toMatch(/^\s*railway\s+redeploy\b/m);
    expect(withoutComments(workflowSource)).not.toMatch(/^\s*railway\s+redeploy\b/m);
  });

  it('binds backend redeploy and smoke recovery to the same exact-image actions', () => {
    const backendSmokeStep = stepNamed(deployBackendJob, 'Verify the live API and board renderer');
    expect(backendSmokeStep).toContain("steps.railway-redeploy.outcome == 'success'");
    expect(deployBackendJob).toContain('expected-image: ${{ needs.build-backend.outputs.image }}:production');
    expect(deployBackendJob).toContain(
      'SMOKE_EXPECTED_DEPLOYMENT_ID: ${{ steps.railway-redeploy.outputs.deployment_id }}',
    );
    expect(deployBackendJob).toContain('SMOKE_EXPECTED_RELEASE: ${{ github.sha }}');
    expect(deployBackendJob).toContain('uses: ./.github/actions/railway-rollback');
    expect(deployBackendJob).toContain(
      'target-deployment-id: ${{ steps.railway-redeploy.outputs.previous_deployment_id }}',
    );
    expect(deployBackendJob).toContain(
      'expected-current-deployment-id: ${{ steps.railway-redeploy.outputs.deployment_id }}',
    );
    expect(deployBackendJob).toContain('Verify backend functionality after rollback');
    expect(deployBackendJob).toContain("steps.backend-smoke.outcome == 'failure'");
    const backendRecoveryFailureStep = stepNamed(deployBackendJob, 'Fail after backend smoke recovery');
    expect(backendRecoveryFailureStep).toContain('ROLLBACK_OUTCOME: ${{ steps.backend-rollback.outcome }}');
    expect(backendRecoveryFailureStep).toContain('if [ "$ROLLBACK_OUTCOME" = "success" ]');
    expect(runBlock(backendRecoveryFailureStep)).not.toContain('${{');
    expect(backendRecoveryFailureStep).toContain('verified automatic rollback restored');
    expect(backendRecoveryFailureStep).toContain('automatic recovery was not verified');
    expect(backendRecoveryFailureStep).toContain('exit 1');
  });

  it('bounds every job, so a hung one cannot hold the concurrency group for six hours', () => {
    // `concurrency: production-deploy` with `cancel-in-progress: false` means a
    // job that hangs blocks EVERY later deploy for GitHub's 6-hour default.
    // That is the wedge docs/operations/production-deploy.md's runbook and
    // production-deploy-watchdog.mjs exist to clean up after; bounding the jobs
    // stops most of it happening. The watchdog only cancels a run that is
    // PARKED — a job that is genuinely executing and hung is not, so the
    // timeout is the only thing that ends it.
    // Scoped to the `jobs:` section: the `on:` block also has two-space keys
    // (`push:`, `workflow_dispatch:`) and they are not jobs.
    const jobsSection = workflowSource.slice(workflowSource.indexOf('\njobs:\n'));
    const jobNames = [...jobsSection.matchAll(/^ {2}([a-z][\w-]*):$/gm)].map(([, name]) => name);
    expect(jobNames.length).toBeGreaterThan(10);
    for (const jobName of jobNames) {
      const job = mappingEntry(workflowSource, jobName, 2);
      if (jobName === 'stage-mobile-ota') {
        // GitHub does not allow timeout-minutes on a reusable-workflow caller.
        // Its called publish job owns the timeout instead.
        expect(job).toContain('uses: ./.github/workflows/mobile-ota-production.yml');
        const otaWorkflow = readFileSync('.github/workflows/mobile-ota-production.yml', 'utf8');
        expect(mappingEntry(otaWorkflow, 'publish', 2)).toMatch(/^ {4}timeout-minutes: \d+$/m);
        continue;
      }
      expect(job, jobName).toMatch(/^ {4}timeout-minutes: \d+$/m);
    }
  });

  it('pins every external action in the credentialed production workflow to a full commit', () => {
    const externalUses = [...workflowSource.matchAll(/^\s*(?:- )?uses:\s+([^\s#]+)/gm)]
      .map(([, action]) => action)
      .filter((action) => !action.startsWith('./'));
    expect(externalUses.length).toBeGreaterThan(10);
    for (const action of externalUses) {
      expect(action, action).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it('announces a held web deploy instead of leaving a grey skip', () => {
    const heldJob = withoutComments(mappingEntry(workflowSource, 'notify-web-held', 2));
    expect(heldJob).toContain("needs.resolve-web-targets.outputs.web_targets == 'none'");
    expect(heldJob).toContain("needs.build-web.result == 'success'");
    expect(heldJob).toContain("needs.publish-next-assets.result == 'success'");
    expect(heldJob).toContain('DISCORD_DEPLOY_WEBHOOK');
    expect(heldJob).toContain('WEB_DEPLOY_TARGETS=none');
  });

  it('reports the Railway web deploy in both Discord notifications', () => {
    // notify-failure's `contains(needs.*.result, 'failure')` only covers jobs it
    // lists, so a Railway deploy that failed while nothing else did would be
    // completely silent without this.
    for (const jobName of ['notify-failure', 'notify-success']) {
      // The `needs:` LIST specifically, not the job text: both jobs also name
      // deploy-web-railway in their `if:` and env, so a whole-job `toContain`
      // stays green on a job that dropped the dependency and can no longer see
      // its result.
      const notifyNeeds = mappingEntry(withoutComments(mappingEntry(workflowSource, jobName, 2)), 'needs', 4);
      expect(notifyNeeds, jobName).toContain('deploy-web-railway');
      expect(notifyNeeds, jobName).toContain('publish-next-assets');
      expect(notifyNeeds, jobName).toContain('resolve-web-targets');
    }
    const successJob = withoutComments(mappingEntry(workflowSource, 'notify-success', 2));
    expect(successJob).toContain("needs.deploy-web-railway.result == 'success'");
    expect(successJob).toContain('deployed (Railway)');
  });

  it('fails the web image build when the PostHog key is empty', () => {
    // The GHCR image is UNGATED by WEB_DEPLOY_TARGETS (always builds), so a
    // missing key here would silently ship a Railway image with client
    // analytics disabled, and nothing downstream catches it.
    const guardStep = stepNamed(buildWebJob, 'Require a PostHog key for the web image build');
    expect(guardStep).toContain('NEXT_PUBLIC_POSTHOG_KEY: ${{ vars.NEXT_PUBLIC_POSTHOG_KEY }}');
    expect(guardStep).toContain('vars.NEXT_PUBLIC_POSTHOG_KEY is unset');
    expect(guardStep).toContain('exit 1');
    // Must run before the image build actually consumes the var.
    expect(buildWebJob.indexOf('Require a PostHog key for the web image build')).toBeLessThan(
      buildWebJob.indexOf('name: Build and push web image'),
    );
  });

  it('rolls the web service back on ANY failed smoke, with no shadow window left', () => {
    // While Vercel served www a Railway smoke failure was a shadow signal: the
    // rollback was suppressed and two steps posted warnings instead. Railway is
    // the live origin now, so a failed smoke must restore the captured
    // last-known-good deployment unconditionally. Re-introducing a
    // `web_vercel`-shaped condition here would silently leave a broken
    // container serving www.
    expect(deployWebRailwayJob).toContain('id: railway-smoke');
    const smokeStep = stepNamed(deployWebRailwayJob, 'Post-deploy smoke against the Railway web origin');
    const regularSmoke = smokeStep.indexOf('node scripts/production-smoke.ts --base');
    const retainedSmoke = smokeStep.indexOf('node scripts/retained-next-assets-smoke.ts --base');
    expect(regularSmoke).toBeGreaterThan(-1);
    expect(retainedSmoke).toBeGreaterThan(regularSmoke);
    expect(smokeStep).toContain('SMOKE_EXPECTED_DEPLOYMENT_ID: ${{ steps.railway-redeploy.outputs.deployment_id }}');
    expect(smokeStep).toContain('SMOKE_EXPECTED_RELEASE: ${{ github.sha }}');

    const rollbackStep = stepNamed(deployWebRailwayJob, 'Restore the previous Railway web deployment');
    expect(rollbackStep).toContain("if: steps.railway-smoke.outcome == 'failure'");
    expect(rollbackStep).not.toContain('web_vercel');

    // The two shadow-window steps are gone, not merely disabled.
    expect(deployWebRailwayJob).not.toContain('Report a shadow Railway smoke failure');
    expect(deployWebRailwayJob).not.toContain('Vercel still serving');

    // Nothing in the job may condition on a resolved Vercel target any more.
    expect(deployWebRailwayJob).not.toContain('web_vercel');
  });
});
