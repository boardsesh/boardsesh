// Run with bare Node in a fresh GitHub-hosted job. No workspace install or
// package lifecycle scripts execute with publish or repository write access.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Release, ReleasePlan } from './lib/npm-release.ts';

const registry = 'https://registry.npmjs.org';
const mcpName = '@boardsesh/mcp';
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function verifyRelease(release: Release, directory: string) {
  const { name, version, tag } = release;
  const slug = name.split('/')[1];
  const expectedTag = name === mcpName ? `mcp-v${version}` : `npm/${slug}/v${version}`;
  if (
    !/^@boardsesh\/(mcp|ble-core|(aurora|kilter|moonboard|quantum|wled|woods)-ble-protocol)$/.test(name) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    tag !== expectedTag
  ) {
    throw new Error('Unexpected public package, version or tag');
  }
  const archive = resolve(directory, `boardsesh-${slug}-${version}.tgz`);
  const metadata = JSON.parse(execFileSync('tar', ['-xOzf', archive, 'package/package.json'], { encoding: 'utf8' }));
  if (
    metadata.name !== name ||
    metadata.version !== version ||
    metadata.private ||
    metadata.scripts ||
    JSON.stringify(metadata).includes('workspace:') ||
    metadata.repository?.url !== 'git+https://github.com/boardsesh/boardsesh.git'
  ) {
    throw new Error(`Invalid publish manifest: ${archive}`);
  }
  return {
    ...release,
    archive,
    integrity: 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64'),
  };
}

type Artifact = ReturnType<typeof verifyRelease>;
async function matchesRegistry({ name, version, integrity }: Artifact) {
  const response = await fetch(`${registry}/${name.replace('/', '%2f')}/${version}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Registry lookup failed for ${name}: ${response.status}`);
  }
  const metadata = (await response.json()) as { dist?: { integrity?: string } };
  if (metadata.dist?.integrity !== integrity) {
    throw new Error(`Conflicting registry bytes at ${name}@${version}`);
  }
  return true;
}

export async function publishMissing(
  artifacts: Artifact[],
  matches: (artifact: Artifact) => Promise<boolean>,
  publish: (artifact: Artifact) => void,
) {
  // Check the entire set before writing anything. A retry after an interrupted
  // publish can only resume with the same tested bytes.
  const existing = await Promise.all(artifacts.map(matches));
  for (const [index, artifact] of artifacts.entries()) {
    if (existing[index]) {
      continue;
    }
    publish(artifact);
    for (let attempt = 0; !(await matches(artifact)); attempt++) {
      if (attempt >= 5) {
        throw new Error(`Registry has not confirmed ${artifact.name}@${artifact.version}`);
      }
      await sleep(2000 * (attempt + 1));
    }
  }
}

async function main() {
  const env = process.env;
  if (
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GITHUB_REPOSITORY !== 'boardsesh/boardsesh' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.NPM_PUBLISH_ENABLED !== 'true' ||
    !env.RELEASE_DIRECTORY
  ) {
    throw new Error('Publishing requires an enabled push to Boardsesh main');
  }
  const directory = env.RELEASE_DIRECTORY;
  const plan: ReleasePlan = JSON.parse(readFileSync(resolve(directory, 'plan.json'), 'utf8'));
  if (plan.commit !== env.GITHUB_SHA || plan.commit !== git('rev-parse', 'HEAD')) {
    throw new Error('Release SHA mismatch');
  }
  const artifacts = plan.releases.map((release) => verifyRelease(release, directory));
  const bleTags: string[] = [];
  for (const { name, tag, notes } of artifacts) {
    if (name === mcpName) {
      continue;
    }
    if (git('tag', '--list', tag)) {
      if (git('rev-list', '-1', tag) !== plan.commit) {
        throw new Error(`Conflicting tag: ${tag}`);
      }
      continue;
    }
    git(
      '-c',
      'user.name=github-actions[bot]',
      '-c',
      'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'tag',
      '-a',
      tag,
      '-m',
      notes.join('\n'),
      plan.commit,
    );
    bleTags.push('refs/tags/' + tag);
  }
  await publishMissing(artifacts, matchesRegistry, ({ archive }) => {
    execFileSync(
      'npm',
      ['publish', archive, '--ignore-scripts', '--access', 'public', '--provenance', '--registry', registry],
      { cwd: directory, stdio: 'inherit' },
    );
  });
  if (bleTags.length) {
    git('push', '--atomic', 'origin', ...bleTags);
  }
  const mcp = artifacts.find((artifact) => artifact.name === mcpName);
  if (mcp) {
    execFileSync(process.execPath, ['packages/mcp/scripts/release.mjs'], {
      stdio: 'inherit',
      env: {
        ...env,
        MCP_RELEASE_VERSION: mcp.version,
        MCP_RELEASE_ARTIFACT_DIR: directory,
        MCP_RELEASE_NOTES: mcp.notes.map((note) => '- ' + note).join('\n'),
      },
    });
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
