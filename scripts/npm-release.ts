import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyRelease } from './publish-npm.mts';
import { resolve } from 'node:path';
import { blePackages, packBle, smokeBle } from './lib/pack-ble';
import {
  latestVersion,
  mcpName,
  mergedChange,
  planReleases,
  releasePaths,
  tagPrefix,
  type Change,
} from './lib/npm-release';

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}
const push = process.env.GITHUB_EVENT_NAME === 'push';
const pull =
  process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request
    : undefined;
const cache = new Map<string, Change>();

const associatedPulls = `query($sha: GitObjectID!) {
  repository(owner: "boardsesh", name: "boardsesh") {
    object(oid: $sha) {
      ... on Commit {
        associatedPullRequests(first: 10) {
          nodes {
            title number body mergedAt lastEditedAt baseRefName mergeCommit { oid }
            timelineItems(first: 100, itemTypes: [RENAMED_TITLE_EVENT]) {
              pageInfo { hasNextPage }
              nodes { ... on RenamedTitleEvent { createdAt previousTitle } }
            }
          }
        }
      }
    }
  }
}`;

function readChange(sha: string): Change {
  const cached = cache.get(sha);
  if (cached) {
    return cached;
  }
  const [subject, ...body] = git('show', '-s', '--format=%s%n%b', sha).split('\n');
  const fallback = { title: subject.replace(/ \(#\d+\)$/, ''), body: body.join('\n') };
  // Merges, squashes and rebases can all have different subjects for the same PR.
  // An API error on main must fail planning, never silently downgrade a release.
  const change = push
    ? mergedChange(
        sha,
        JSON.parse(
          execFileSync('gh', ['api', 'graphql', '-f', 'query=' + associatedPulls, '-f', 'sha=' + sha], {
            encoding: 'utf8',
          }),
        ).data.repository.object.associatedPullRequests.nodes,
        fallback,
      )
    : fallback;
  cache.set(sha, change);
  return change;
}

function plan() {
  const commit = git('rev-parse', 'HEAD');
  const tags = git('tag', '--list', 'npm/*/v*', 'mcp-v*').split('\n');
  const previous: Record<string, string> = {};
  const changes: Record<string, Change[]> = {};
  const specs = [...blePackages, mcpName].map((name) => {
    const directory = name === mcpName ? 'packages/mcp' : `packages/shared/${name.split('/')[1]}`;
    const manifest = JSON.parse(readFileSync(`${directory}/package.json`, 'utf8'));
    if (manifest.name !== name) {
      throw new Error(`Expected package ${name}`);
    }
    const spec = {
      name,
      initial: name === mcpName ? '0.2.0' : '1.0.0',
      dependencies: Object.keys(manifest.dependencies ?? {}).filter((dependency) =>
        dependency.startsWith('@boardsesh/'),
      ),
    };
    const version = latestVersion(spec, tags);
    if (version) {
      previous[name] = version;
      const tag = tagPrefix(name) + version;
      const tip = pull?.base.sha ?? commit;
      if (push) {
        git('merge-base', '--is-ancestor', tag, commit);
      }
      const paths = releasePaths(name);
      changes[name] = git('rev-list', '--first-parent', `${tag}..${tip}`, '--', ...paths)
        .split('\n')
        .filter(Boolean)
        .map(readChange);
      if (pull && git('diff', '--name-only', tip, commit, '--', ...paths)) {
        changes[name].push({ title: pull.title, body: pull.body, number: pull.number });
      }
    }
    return spec;
  });
  return planReleases(commit, specs, previous, changes);
}

// Consumers of a new protocol will resolve unchanged packages from npm.
// Check those exact versions too, so an unreleased local export can't mask
// a missing dependency bump. Keep the ordinary local pack command offline.
async function usePublishedPackage(directory: string, name: string, version: string) {
  const slug = name.split('/')[1];
  const response = await fetch('https://registry.npmjs.org/' + name.replace('/', '%2f') + '/' + version, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error('Cannot resolve published dependency ' + name + '@' + version);
  }
  const metadata = (await response.json()) as { dist: { integrity: string } };
  const archive = await fetch('https://registry.npmjs.org/' + name + '/-/' + slug + '-' + version + '.tgz', {
    signal: AbortSignal.timeout(20000),
  });
  const bytes = Buffer.from(await archive.arrayBuffer());
  if (!archive.ok || metadata.dist.integrity !== 'sha512-' + createHash('sha512').update(bytes).digest('base64')) {
    throw new Error('Invalid registry archive for ' + name);
  }
  writeFileSync(resolve(directory, 'boardsesh-' + slug + '-' + version + '.tgz'), bytes);
}

async function main() {
  const releasePlan = plan();
  const json = JSON.stringify(releasePlan, null, 2) + '\n';
  console.log(json);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = releasePlan.releases.map(({ name, version }) => `- ${name}@${version}`).join('\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## npm release preview\n\n${summary || 'No new versions'}\n`);
  }
  if (!process.argv.includes('--pack')) {
    return;
  }
  const root = resolve('.boardsesh/npm-release');
  mkdirSync(root, { recursive: true });
  const outputDir = mkdtempSync(resolve(root, 'pack-'));
  const { versions } = releasePlan;
  await packBle(outputDir, versions);
  await smokeBle(outputDir, versions);
  const selected = new Set(releasePlan.releases.map((release) => release.name));
  if (
    (push || pull) &&
    blePackages.some((name) => selected.has(name)) &&
    blePackages.some((name) => !selected.has(name))
  ) {
    await Promise.all(
      blePackages
        .filter((name) => !selected.has(name))
        .map((name) => usePublishedPackage(outputDir, name, versions[name])),
    );
    await smokeBle(outputDir, versions);
  }
  const env = { ...process.env, MCP_RELEASE_VERSION: versions[mcpName] };
  for (const script of ['package', 'smoke']) {
    execFileSync(process.execPath, [`packages/mcp/scripts/${script}.mjs`], { env, stdio: 'inherit' });
  }
  const archive = `boardsesh-mcp-${versions[mcpName]}.tgz`;
  for (const filename of [archive, archive + '.sha256', 'INSTALL.md', 'smoke.mjs', 'prepare-install.mjs']) {
    const source = filename.endsWith('.mjs') ? 'scripts' : 'artifacts';
    copyFileSync(`packages/mcp/${source}/${filename}`, resolve(outputDir, filename));
  }
  for (const release of releasePlan.releases) {
    verifyRelease(release, outputDir);
  }
  writeFileSync(resolve(outputDir, 'plan.json'), json);
  console.log(`Checked release archives: ${outputDir}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `directory=${outputDir}\nrelease=${releasePlan.releases.length > 0}\n`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
