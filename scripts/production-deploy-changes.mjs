#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isAppAffecting } from './lib/expo-web-inputs.mjs';
import { isNativeAppAffecting } from './lib/app-build-inputs.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const ZERO_SHA = '0000000000000000000000000000000000000000';
const ALL_TARGETS = Object.freeze({
  web: true,
  backend: true,
  app: true,
  ota: true,
  cloudflare: true,
  staticAssets: true,
  docs: true,
});
const FULL_COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

function fullDeploy(reason) {
  return {
    ...ALL_TARGETS,
    deploymentBaseSha: '',
    changedFiles: [],
    fullBuild: true,
    reason,
  };
}

function asWorkflowRuns(payload) {
  if (!payload || !Array.isArray(payload.workflow_runs)) {
    return null;
  }
  return payload.workflow_runs;
}

// The newest successful main run by run id, never the first one listed. The
// workflow reads the plain workflow listing, because the search-backed filters
// (`status=`, `branch=`) twice handed back a months-old success ahead of the
// newer ones (runs 41618818054 and 41650355602, 2026-11-03). That stale base
// marked every target changed and sent the critical-OTA walk paging back
// months until it tripped on a duplicate run.
function selectLatestSuccessfulPriorRun(payload, { currentRunId = '' } = {}) {
  const workflowRuns = asWorkflowRuns(payload);
  if (!workflowRuns) {
    return null;
  }

  let latest = null;
  for (const run of workflowRuns) {
    const headSha = typeof run?.head_sha === 'string' ? run.head_sha.trim() : '';
    const runId = run?.id;
    if (
      run?.status === 'completed' &&
      run?.conclusion === 'success' &&
      run?.head_branch === 'main' &&
      Number.isSafeInteger(runId) &&
      runId > 0 &&
      FULL_COMMIT_SHA_PATTERN.test(headSha) &&
      headSha !== ZERO_SHA &&
      (currentRunId === '' || String(runId) !== String(currentRunId)) &&
      (latest === null || runId > latest.id)
    ) {
      latest = run;
    }
  }
  return latest;
}

function isProductionDeployControlFile(filePath) {
  return filePath === '.github/workflows/production-deploy.yml' || filePath === 'scripts/production-deploy-changes.mjs';
}

// CI-only files that never reach production: the deploy watchdog is a
// scheduled janitor for the concurrency group, not shipped code, so editing it
// must not queue a web deploy of its own.
function isProductionDeployWatchdogFile(filePath) {
  return (
    filePath === '.github/workflows/production-deploy-watchdog.yml' ||
    filePath === 'scripts/production-deploy-watchdog.mjs' ||
    filePath === 'scripts/production-deploy-watchdog.test.mjs'
  );
}

function isProductionDeployTestFile(filePath) {
  return (
    // Direct Vitest suites in this directory are CI inputs, including new ones.
    // Keep runtime scripts and nested fixtures subject to normal classification.
    /^scripts\/__tests__\/[^/]+\.test\.ts$/.test(filePath) ||
    filePath === 'scripts/production-backend-smoke.test.mjs' ||
    filePath === 'scripts/production-deploy-changes.test.mjs' ||
    filePath === 'scripts/production-web-deploy-targets.test.mjs' ||
    filePath === 'scripts/railway-deployment-rollback.test.mjs' ||
    filePath === 'scripts/railway-deployment-status.test.mjs' ||
    filePath === 'scripts/production-smoke.test.ts' ||
    filePath === 'scripts/mobile-ota-promote.test.ts' ||
    filePath === 'scripts/mobile-ota-unreleased-native.test.ts' ||
    filePath === 'scripts/mobile-ota-schema-ready.test.mjs' ||
    filePath === 'scripts/mobile-ota-server-ready.test.mjs' ||
    filePath === 'scripts/mobile-ota-stage-verify.test.ts'
  );
}

function sharedWebPolicy(filePath) {
  return (
    filePath === 'packages/web/app/lib/crawler-policy.ts' || filePath === 'packages/web/app/lib/marketing-page-cache.ts'
  );
}

// Cloudflare zone config-as-code: the desired state and the script that
// converges it. Deliberately NOT web-affecting (see isWebAffecting) — a cache
// rule or WAF edit changes the edge, not the Next build, so it must not queue a
// web deploy of its own.
function isCloudflareAffecting(filePath) {
  return (
    filePath.startsWith('infra/cloudflare/') ||
    filePath === 'infra/ota/hosting.json' ||
    filePath === 'infra/ota/server.ts' ||
    sharedWebPolicy(filePath) ||
    filePath === 'scripts/cloudflare-apply.ts' ||
    filePath === 'scripts/cloudflare-apply.test.ts'
  );
}

function isStaticAssetsAffecting(filePath) {
  return (
    (filePath.startsWith('packages/docs/media/') && /\.(?:webp|mp4|webm)$/.test(filePath)) ||
    (filePath.startsWith('packages/web/public/images/') && filePath.endsWith('.webp')) ||
    (filePath.startsWith('packages/web/public/videos/') && (filePath.endsWith('.mp4') || filePath.endsWith('.webm'))) ||
    filePath === 'packages/web/public/brand/boardsesh-mark.webp' ||
    (filePath.startsWith('packages/web/public/icons/') && filePath.endsWith('.png')) ||
    filePath === 'packages/web/app/favicon.ico' ||
    filePath === 'packages/web/app/icon.png' ||
    filePath.startsWith('packages/shared/static-assets/') ||
    filePath === 'scripts/generate-static-assets.ts' ||
    filePath === 'scripts/lib/static-asset-catalog.ts' ||
    filePath === 'scripts/upload-static-assets.ts' ||
    filePath === 'scripts/lib/static-asset-upload.ts'
  );
}

function isDocsAffecting(filePath) {
  return (
    filePath.startsWith('packages/docs/') ||
    filePath.startsWith('packages/shared/docs-links/') ||
    filePath.startsWith('packages/shared/developer-docs/') ||
    filePath.startsWith('packages/shared/auth-protocol/') ||
    filePath.startsWith('packages/shared/graphql/') ||
    filePath.startsWith('packages/shared/i18n/') ||
    filePath.startsWith('packages/shared/velvet-tokens/') ||
    filePath.startsWith('packages/shared/static-assets/') ||
    filePath.startsWith('packages/shared/store-links/') ||
    filePath.startsWith('packages/shared/web-api-docs/') ||
    filePath.startsWith('packages/shared/public-api/') ||
    filePath.startsWith('packages/shared-schema/') ||
    filePath === 'packages/web/app/favicon.ico' ||
    filePath === 'packages/web/app/icon.png' ||
    filePath === 'packages/web/public/brand/boardsesh-mark.webp' ||
    filePath.startsWith('packages/web/public/icons/') ||
    filePath === 'deploy/docs-subdomain/_headers' ||
    filePath === 'deploy/docs-subdomain/_redirects' ||
    filePath === 'deploy/docs-subdomain/_routes.json' ||
    filePath.startsWith('deploy/docs-subdomain/functions/') ||
    filePath === 'pnpm-lock.yaml' ||
    filePath === 'pnpm-workspace.yaml' ||
    filePath === 'package.json' ||
    filePath === 'vite.config.ts' ||
    filePath.startsWith('patches/')
  );
}

function isBackendAffecting(filePath) {
  return (
    // The [skip ci] changelog push lands in the next run's range after every OTA;
    // only the app reads the file, so it must not rebuild and redeploy the backend.
    (filePath.startsWith('packages/') &&
      !filePath.startsWith('packages/docs/') &&
      filePath !== 'packages/mobile/src/data/changelog.generated.json') ||
    filePath === 'Dockerfile.backend' ||
    filePath === 'scripts/create-service-docker-context.mjs' ||
    filePath === 'scripts/production-backend-smoke.mjs' ||
    filePath === 'scripts/railway-deployment-rollback.mjs' ||
    filePath === 'scripts/railway-deployment-status.mjs' ||
    // The composite action that redeploys BOTH Railway services. It carries the
    // capture/redeploy/poll/rollback logic that used to be inline in the
    // workflow, so a change to it changes how the backend ships.
    filePath.startsWith('.github/actions/railway-redeploy/') ||
    filePath.startsWith('.github/actions/railway-rollback/') ||
    filePath === 'railway.toml' ||
    filePath === 'pnpm-lock.yaml' ||
    filePath === 'pnpm-workspace.yaml' ||
    filePath === 'package.json' ||
    filePath === '.github/workflows/production-deploy.yml'
  );
}

// GitHub's own files: workflows, actions and settings. None of them is in the
// web image. The two actions that redeploy the Railway services still count as
// web, and production-deploy.yml is a control file.
function isCiOnlyFile(filePath) {
  return filePath.startsWith('.github/') && !/^\.github\/actions\/railway-(?:redeploy|rollback)\//.test(filePath);
}

function isWebAffecting(filePath) {
  return !(
    filePath === 'scripts/deploy-timings.ts' ||
    isCiOnlyFile(filePath) ||
    filePath === 'scripts/build-expo-web-export.sh' ||
    filePath === 'scripts/lib/prepare-expo-web-production.sh' ||
    filePath === 'scripts/lib/verify-expo-web-production.sh' ||
    filePath === 'scripts/lib/patch-expo-web-pwa-manifest.mjs' ||
    filePath === 'scripts/lib/inspect-expo-web-export.mjs' ||
    filePath.startsWith('mobile/') ||
    filePath.startsWith('packages/mobile/') ||
    filePath.startsWith('packages/docs/') ||
    filePath.startsWith('deploy/docs-subdomain/') ||
    filePath.startsWith('docs/') ||
    filePath.endsWith('.md') ||
    filePath === 'scripts/production-backend-smoke.mjs' ||
    isProductionDeployTestFile(filePath) ||
    isProductionDeployWatchdogFile(filePath) ||
    (isCloudflareAffecting(filePath) && !sharedWebPolicy(filePath))
  );
}

// Frozen stable QA checks out the staged source commit. Browser smoke changes
// need a fresh stage so preparation can qualify the corrected tests without
// waiting for an unrelated native-app change.
// The generated changelog is written by promotion itself, so it must not queue another OTA.
function isOtaAffecting(filePath) {
  return (
    filePath.startsWith('packages/web/e2e/expo-web/') ||
    (filePath !== 'packages/mobile/src/data/changelog.generated.json' && isNativeAppAffecting(filePath, 'production'))
  );
}

function classifyChangedFiles(changedFiles) {
  const targets = {
    web: false,
    backend: false,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  };

  for (const filePath of changedFiles) {
    if (isProductionDeployTestFile(filePath) || isProductionDeployWatchdogFile(filePath)) {
      continue;
    }
    if (isProductionDeployControlFile(filePath)) {
      return { ...ALL_TARGETS };
    }
    if (isBackendAffecting(filePath)) {
      targets.backend = true;
    }
    if (isWebAffecting(filePath)) {
      targets.web = true;
    }
    if (isAppAffecting(filePath)) {
      targets.app = true;
    }
    if (isOtaAffecting(filePath)) {
      targets.ota = true;
    }
    if (isCloudflareAffecting(filePath)) {
      targets.cloudflare = true;
    }
    if (isStaticAssetsAffecting(filePath)) {
      targets.staticAssets = true;
    }
    if (isDocsAffecting(filePath)) {
      targets.docs = true;
    }
  }

  return targets;
}

function createCliGit({ cwd = process.cwd() } = {}) {
  const runGit = (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  return {
    commitExists(commitSha) {
      try {
        runGit(['cat-file', '-e', `${commitSha}^{commit}`]);
        return true;
      } catch {
        return false;
      }
    },
    isAncestor(ancestorSha, descendantSha) {
      try {
        runGit(['merge-base', '--is-ancestor', ancestorSha, descendantSha]);
        return true;
      } catch {
        return false;
      }
    },
    changedFiles(baseSha, headSha) {
      // Treat a move as deletion + addition so moving app code outside its
      // roots still rebuilds the app that lost that code.
      const output = runGit(['diff', '--no-renames', '--name-only', baseSha, headSha]);
      return output === '' ? [] : output.split('\n').filter(Boolean);
    },
  };
}

function determineProductionDeployChanges({ eventName, headSha, currentRunId = '', runsPayload, git }) {
  const priorRun = selectLatestSuccessfulPriorRun(runsPayload, { currentRunId });
  if (!priorRun) {
    return fullDeploy(eventName === 'workflow_dispatch' ? 'workflow_dispatch' : 'missing-successful-baseline');
  }

  const deploymentBaseSha = priorRun.head_sha.trim();
  const normalizedHeadSha = typeof headSha === 'string' ? headSha.trim() : '';
  if (!FULL_COMMIT_SHA_PATTERN.test(normalizedHeadSha) || normalizedHeadSha === ZERO_SHA) {
    return fullDeploy('missing-or-invalid-head-sha');
  }

  try {
    if (!git.commitExists(deploymentBaseSha) || !git.commitExists(normalizedHeadSha)) {
      return fullDeploy('unreachable-baseline-or-head');
    }
    if (!git.isAncestor(deploymentBaseSha, normalizedHeadSha)) {
      return fullDeploy('baseline-is-not-an-ancestor');
    }

    // Manual recovery still builds everything, but critical OTA detection needs
    // the same validated merge range so a superseded urgent PR is not lost.
    if (eventName === 'workflow_dispatch') {
      return { ...fullDeploy('workflow_dispatch'), deploymentBaseSha };
    }

    const changedFiles = git.changedFiles(deploymentBaseSha, normalizedHeadSha);
    const targets = classifyChangedFiles(changedFiles);
    return {
      ...targets,
      deploymentBaseSha,
      changedFiles,
      fullBuild: false,
      reason: 'cumulative-diff',
    };
  } catch {
    return fullDeploy('git-comparison-failed');
  }
}

function parseCliArguments(argv) {
  const options = {
    eventName: process.env.GITHUB_EVENT_NAME ?? '',
    headSha: process.env.GITHUB_SHA ?? '',
    currentRunId: process.env.GITHUB_RUN_ID ?? '',
    runsJsonPath: '',
    outputPath: process.env.GITHUB_OUTPUT ?? '',
  };

  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 1) {
    const argument = argv[argumentIndex];
    const optionValue = argv[argumentIndex + 1];
    switch (argument) {
      case '--event':
        options.eventName = optionValue ?? '';
        argumentIndex += 1;
        break;
      case '--head':
        options.headSha = optionValue ?? '';
        argumentIndex += 1;
        break;
      case '--run-id':
        options.currentRunId = optionValue ?? '';
        argumentIndex += 1;
        break;
      case '--runs-json':
        options.runsJsonPath = optionValue ?? '';
        argumentIndex += 1;
        break;
      case '--output':
        options.outputPath = optionValue ?? '';
        argumentIndex += 1;
        break;
      default:
        throw new Error(`unknown argument: ${argument}`);
    }
  }

  return options;
}

function readRunsPayload(filePath) {
  if (!filePath) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function formatGitHubOutputs(result) {
  return [
    `web=${result.web}`,
    `backend=${result.backend}`,
    `app=${result.app}`,
    `ota=${result.ota}`,
    `cloudflare=${result.cloudflare}`,
    `static_assets=${result.staticAssets}`,
    `docs=${result.docs}`,
    `deployment_base_sha=${result.deploymentBaseSha}`,
  ].join('\n');
}

/** Human-readable target summary, derived from the emitted outputs so the two can't drift. */
function summariseTargets(result) {
  return formatGitHubOutputs(result)
    .split('\n')
    .filter((line) => !line.startsWith('deployment_base_sha='))
    .join('; ');
}

function runCli(argv) {
  const options = parseCliArguments(argv);
  const result = determineProductionDeployChanges({
    eventName: options.eventName,
    headSha: options.headSha,
    currentRunId: options.currentRunId,
    runsPayload: readRunsPayload(options.runsJsonPath),
    git: createCliGit(),
  });
  const outputs = `${formatGitHubOutputs(result)}\n`;

  if (options.outputPath) {
    appendFileSync(options.outputPath, outputs, 'utf8');
  } else {
    process.stdout.write(outputs);
  }

  console.error(
    `production-deploy-changes: ${result.reason}; base=${result.deploymentBaseSha || 'none'}; ` +
      // Derived from formatGitHubOutputs, not hand-listed: the two drifted apart
      // when `cloudflare` was added (#3837) and the deploy log then could not
      // say whether the Cloudflare apply had been targeted — precisely the
      // question you ask when that job misbehaves. Deriving it means a new
      // target shows up here for free.
      summariseTargets(result),
  );
  if (result.changedFiles.length > 0) {
    console.error(`Changed files since deployment baseline:\n${result.changedFiles.join('\n')}`);
  }
  console.error(
    `Native OTA: ${result.ota ? 'build' : 'skip'}; qualifying paths: ${result.changedFiles.filter(isOtaAffecting).join(', ') || '(none)'}`,
  );
  console.error(
    `Browser app: ${result.app ? 'build' : 'skip'}; qualifying paths: ${result.changedFiles.filter(isAppAffecting).join(', ') || '(none)'}`,
  );
  return result;
}

if (process.argv[1] === scriptPath) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`production-deploy-changes: ${error.message}`);
    process.exit(1);
  }
}

export {
  classifyChangedFiles,
  summariseTargets,
  createCliGit,
  determineProductionDeployChanges,
  formatGitHubOutputs,
  isAppAffecting,
  isBackendAffecting,
  isDocsAffecting,
  isProductionDeployControlFile,
  isProductionDeployTestFile,
  isProductionDeployWatchdogFile,
  isStaticAssetsAffecting,
  isWebAffecting,
  readRunsPayload,
  selectLatestSuccessfulPriorRun,
};
