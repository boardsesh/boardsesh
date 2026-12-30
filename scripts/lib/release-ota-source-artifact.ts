/// <reference types="node" />

/** Bootstrap proof for an OTA published before a maintenance branch existed. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyServedExport } from '../mobile-ota-promote.ts';
import { extractArtifactZip } from '../mobile-ota-stable-artifacts.ts';
import { assertSourceMapExportHashes, parseJsonObject } from './mobile-sourcemap-artifacts.ts';
import { OTA_APP_ID } from './ota-branch-probe.ts';
import { parseStageReceipt } from './ota-archive.ts';
import { sha256HexToBase64Url } from './ota-boot-check.ts';
import { DEFAULT_BRANCH, object, validateExport } from './ota-publish-protocol.ts';
import {
  createStableGithubClient,
  githubId,
  parseTrustedArtifact,
  parseTrustedRun,
  SOURCE_WORKFLOW,
  type TrustedWorkflowRun,
} from './ota-stable-github.ts';
import { mobileUpdateDeployed, type Api } from './release-ota-deploy-jobs.ts';
import type { ReleaseHead } from './release-ota-source.ts';
import type { Platform } from './release-tags.ts';

const DIRECT_WORKFLOW = '.github/workflows/mobile-ota-production.yml';
const STAGE = 'mobile-ota-stage';

interface SourcePublication {
  run: TrustedWorkflowRun;
  staged: boolean;
}

/** A deployment that failed elsewhere still counts when its own mobile jobs all passed. */
export async function trustedMainPublication(api: Api, input: unknown, repository: string): Promise<SourcePublication> {
  const workflow = object(input, 'Source workflow run');
  const staged = workflow.path === SOURCE_WORKFLOW;
  const run = parseTrustedRun(input, repository, staged ? SOURCE_WORKFLOW : DIRECT_WORKFLOW);
  const eligible = run.status === 'completed' && (staged || workflow.event === 'workflow_dispatch');
  const failedDeploy = staged && run.conclusion === 'failure';
  if (!eligible || !(run.conclusion === 'success' || (failedDeploy && (await mobileUpdateDeployed(api, run))))) {
    throw new Error('Expected a main deployment that promoted its mobile OTA, or a successful direct OTA dispatch.');
  }
  return { run, staged };
}

/** The device manifest has no commit. Its timestamp narrows the search, never proves the source. */
export async function discoverSourceRun(api: Api, createdAt: string): Promise<number> {
  const published = Date.parse(createdAt);
  const start = new Date(published - 4 * 60 * 60_000).toISOString().slice(0, 19) + 'Z';
  const end = new Date(published + 60_000).toISOString().slice(0, 19) + 'Z';
  const query = new URLSearchParams({
    branch: 'main',
    status: 'completed',
    per_page: '100',
    created: `${start}..${end}`,
  });
  const candidates: number[] = [];
  for (const workflow of [SOURCE_WORKFLOW, DIRECT_WORKFLOW]) {
    const path = `/actions/workflows/${workflow.split('/').at(-1)}/runs?${query}`;
    const result = object(await api(path), 'Workflow search');
    if (!Array.isArray(result.workflow_runs) || result.total_count !== result.workflow_runs.length) {
      throw new Error('Incomplete publication history. Provide the exact SOURCE_RUN_ID.');
    }
    for (const input of result.workflow_runs) {
      const run = object(input, 'Workflow run');
      if (!(Date.parse(String(run.run_started_at)) <= published && Date.parse(String(run.updated_at)) >= published)) {
        continue;
      }
      const runId = githubId(run.id, 'Workflow run ID');
      // A green deployment can rightly skip production promotion, so its jobs decide too.
      const deployed =
        workflow === SOURCE_WORKFLOW
          ? run.event === 'push' &&
            ['success', 'failure'].includes(String(run.conclusion)) &&
            (await mobileUpdateDeployed(api, {
              runId,
              runAttempt: githubId(run.run_attempt, 'Workflow run attempt'),
              headSha: String(run.head_sha),
            }))
          : run.conclusion === 'success';
      if (deployed) {
        candidates.push(runId);
      }
    }
  }
  if (candidates.length !== 1) {
    throw new Error(
      `Provide the exact SOURCE_RUN_ID. Overlapping main publication runs: ${candidates.join(', ') || 'none'}.`,
    );
  }
  return candidates[0];
}

export function selectSourceArchive(
  response: unknown,
  publication: SourcePublication,
  platform: Platform,
): { artifactId: number; isStage: boolean } {
  const { run, staged } = publication;
  const listing = object(response, 'Source artifacts');
  if (!Array.isArray(listing.artifacts) || listing.total_count !== listing.artifacts.length) {
    throw new Error('Incomplete source artifact listing.');
  }
  // mobile-ota-production.yml stages each platform separately. A direct dispatch
  // puts every requested platform in its own directory in one "direct" archive.
  const matrixPlatform = staged ? platform : 'direct';
  const candidateNames = [`ota-diagnostics-${matrixPlatform}-${run.headSha}-${run.runAttempt}`];
  if (staged) {
    candidateNames.push(STAGE);
  }
  for (const name of candidateNames) {
    const matches = listing.artifacts.filter((entry) => object(entry, 'Artifact').name === name);
    if (matches.length > 1) {
      throw new Error(`Ambiguous source archive ${name}.`);
    }
    if (matches.length === 1) {
      return { artifactId: parseTrustedArtifact(matches[0], run, name).artifactId, isStage: name === STAGE };
    }
  }
  throw new Error(`No retained ${platform} export for source workflow run ${run.runId}.`);
}

interface ExpectedSource {
  platform: Platform;
  runtime: string;
  updatesUrl: string;
  live: ReleaseHead;
  fetchImpl?: typeof fetch;
}

export async function verifySourceArchive(
  directory: string,
  isStage: boolean,
  publication: SourcePublication,
  expected: ExpectedSource,
): Promise<void> {
  const { run, staged } = publication;
  const { platform, runtime, live, updatesUrl } = expected;
  const root = join(directory, platform);
  const exportDir = isStage ? root : join(root, 'export');
  const receipt = parseJsonObject(join(isStage ? directory : root, 'receipt.json'), 'Source OTA receipt');
  if (receipt.commitHash !== run.headSha) {
    throw new Error('Source receipt differs from workflow SHA.');
  }
  if (isStage) {
    if (!staged) {
      throw new Error('Only a production deployment can supply a staged archive.');
    }
  } else if (
    receipt.platform !== platform ||
    receipt.mapsAccepted !== true ||
    receipt.branch !== (staged ? 'pr-staging' : DEFAULT_BRANCH)
  ) {
    throw new Error('Unverified branch, platform or source-map receipt for the publication.');
  }
  const proof = isStage ? parseStageReceipt(receipt).platforms[platform] : receipt;
  const bundleSha256 = proof.bundleSha256;
  if (
    proof.runtimeVersion !== runtime ||
    typeof bundleSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(bundleSha256) ||
    sha256HexToBase64Url(bundleSha256) !== live.bundleHash
  ) {
    throw new Error('Archived runtime or bundle differs from the production OTA.');
  }
  assertSourceMapExportHashes(exportDir, proof.fileHashes);
  const archive = validateExport(exportDir, platform, bundleSha256);
  if (archive.appId !== OTA_APP_ID) {
    throw new Error('Source archive is for a different OTA application.');
  }
  // Verify all assets and Expo config too, including a second read of the same live update ID.
  await verifyServedExport(updatesUrl, archive, runtime, expected.fetchImpl ?? fetch, DEFAULT_BRANCH, live.updateId);
}

export async function proveMainSource(
  options: ExpectedSource & {
    repository: string;
    token: string;
    sourceRunId?: number;
  },
): Promise<{ sourceSha: string; runId: number }> {
  const { repository, token, fetchImpl = fetch } = options;
  const client = createStableGithubClient({ repository, token, fetchImpl });
  const api: Api = async (path) => {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}${path}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`GitHub source lookup failed (${response.status}).`);
    }
    return response.json();
  };
  const runId = githubId(
    options.sourceRunId ?? (await discoverSourceRun(api, options.live.createdAt)),
    'SOURCE_RUN_ID',
  );
  const publication = await trustedMainPublication(api, await api(`/actions/runs/${runId}`), repository);
  if (publication.run.runId !== runId) {
    throw new Error('Source run identity changed.');
  }
  const { artifactId, isStage } = selectSourceArchive(
    await api(`/actions/runs/${runId}/artifacts?per_page=100`),
    publication,
    options.platform,
  );
  const scratch = mkdtempSync(join(tmpdir(), 'release-ota-source-'));
  try {
    const zip = join(scratch, 'export.zip');
    const tree = join(scratch, 'source');
    writeFileSync(zip, await client.downloadArtifact(artifactId));
    extractArtifactZip(zip, tree);
    await verifySourceArchive(tree, isStage, publication, options);
    return { sourceSha: publication.run.headSha, runId };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
