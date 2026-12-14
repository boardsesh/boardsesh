import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { manifest, packageRoot } from './release-manifest.mjs';

// Only the post-merge workflow invokes this script, after all desktop checks.
if (process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF !== 'refs/heads/main') {
  throw new Error('MCP releases are published only by a push to main.');
}
const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.GITHUB_SHA;
if (repository !== 'boardsesh/boardsesh' || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
  throw new Error('Expected the Boardsesh repository and an exact release commit.');
}
const { version } = manifest;
const artifacts = path.resolve(process.env.MCP_RELEASE_ARTIFACT_DIR ?? path.join(packageRoot, 'artifacts'));
const tag = `mcp-v${version}`;
const archiveName = `boardsesh-mcp-${version}.tgz`;
const archivePath = path.join(artifacts, archiveName);
const checksumPath = `${archivePath}.sha256`;
const assets = [archivePath, checksumPath, path.join(artifacts, 'INSTALL.md')];
const digests = new Map();
for (const filename of assets) {
  digests.set(
    path.basename(filename),
    createHash('sha256')
      .update(await readFile(filename))
      .digest('hex'),
  );
}
if ((await readFile(checksumPath, 'utf8')).trim() !== `${digests.get(archiveName)}  ${archiveName}`) {
  throw new Error('MCP release archive does not match its checksum.');
}

function github(argumentsList) {
  return execFileSync('gh', argumentsList, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function getOptional(endpoint) {
  try {
    return JSON.parse(github(['api', endpoint]));
  } catch (error) {
    if (/\(HTTP 404\)/.test(String(error.stderr ?? ''))) {
      return undefined;
    }
    throw error;
  }
}

function findRelease() {
  const published = getOptional(`repos/${repository}/releases/tags/${tag}`);
  if (published) {
    return published;
  }
  // GitHub's by-tag endpoint may omit drafts. Look for a partially completed
  // upload under this tag before attempting to create a release.
  const draft = github([
    'api',
    `repos/${repository}/releases?per_page=100`,
    '--paginate',
    '--jq',
    `.[] | select(.draft and .tag_name == "${tag}")`,
  ]).trim();
  return draft ? JSON.parse(draft) : undefined;
}

function missingAssets(release) {
  if (release.target_commitish !== commit) {
    throw new Error('MCP release belongs to another commit.');
  }
  for (const { name, digest } of release.assets) {
    if (!digests.has(name) || digest !== `sha256:${digests.get(name)}`) {
      throw new Error(`Unexpected MCP release asset or checksum for ${name}.`);
    }
  }
  return assets.filter((filename) => !release.assets.some(({ name }) => name === path.basename(filename)));
}

const existing = findRelease();
const tagPath = `repos/${repository}/git/ref/tags/${tag}`;
const ref = getOptional(tagPath);
if (ref && (!existing || ref.object.sha !== commit)) {
  throw new Error('Conflicting MCP release tag.');
}
if (!existing || existing.draft) {
  const missing = existing ? missingAssets(existing) : assets;
  if (!existing) {
    const notesPath = path.join(artifacts, 'release-notes.md');
    const notes = process.env.MCP_RELEASE_NOTES?.trim();
    await writeFile(
      notesPath,
      `Local Boardsesh MCP for Claude Desktop and Codex. Requires Node.js 22.18 or newer.\n\n` +
        `Install with \`npm install -g @boardsesh/mcp@${version}\` and run \`boardsesh-mcp login\`. ` +
        `Your Boardsesh account is sufficient. No client secret is needed.\n\n` +
        `You can also download ${archiveName} and INSTALL.md below. Verify the archive with the attached SHA-256 checksum.\n\n` +
        (notes ? `${notes}\n\n` : '') +
        `Source commit: ${commit}\n`,
    );
    github([
      'release',
      'create',
      tag,
      '--repo',
      repository,
      '--target',
      commit,
      '--title',
      `Boardsesh MCP ${version}`,
      '--notes-file',
      notesPath,
      '--draft',
      '--prerelease',
      '--latest=false',
    ]);
  }
  // Only fill missing assets. A mismatching partial upload needs operator
  // attention, even for a retry on the same commit.
  if (missing.length > 0) {
    github(['release', 'upload', tag, '--repo', repository, ...missing]);
  }
  const draft = findRelease();
  if (!draft?.draft || missingAssets(draft).length > 0) {
    throw new Error('MCP release draft is incomplete.');
  }
  github(['release', 'edit', tag, '--repo', repository, '--draft=false', '--prerelease', '--latest=false']);
}
const published = existing && !existing.draft ? existing : findRelease();
if (
  !published ||
  published.draft ||
  missingAssets(published).length > 0 ||
  getOptional(tagPath)?.object.sha !== commit
) {
  throw new Error('MCP release publication could not be verified.');
}
console.log(published.html_url);
