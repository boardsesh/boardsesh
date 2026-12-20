import { inc, major, rcompare, valid, gte } from 'semver';
import { parseConventional } from './commit-message-transform';

export const mcpName = '@boardsesh/mcp';
export type PackageSpec = {
  name: string;
  initial: string;
  dependencies: string[];
};
export type Change = { title: string; body?: string | null; number?: number };
export type Release = { name: string; version: string; tag: string; notes: string[] };
export type ReleasePlan = { commit: string; versions: Record<string, string>; releases: Release[] };

export function tagPrefix(name: string) {
  return name === mcpName ? 'mcp-v' : `npm/${name.slice('@boardsesh/'.length)}/v`;
}

export function latestVersion(spec: PackageSpec, tags: string[]): string | undefined {
  const prefix = tagPrefix(spec.name);
  return tags
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => tag.slice(prefix.length))
    .filter((version) => valid(version) === version && /^\d+\.\d+\.\d+$/.test(version) && gte(version, spec.initial))
    .sort(rcompare)[0];
}

const increments = ['patch', 'minor', 'major'] as const;

function incrementFor({ title, body }: Change) {
  const parsed = parseConventional(title, body);
  if (parsed?.breaking) {
    return 'major';
  }
  if (parsed?.type === 'feat') {
    return 'minor';
  }
  if (['fix', 'perf', 'revert'].includes(parsed?.type ?? '') || title.startsWith('Revert "')) {
    return 'patch';
  }
  return null;
}

// Dependency edges come from the workspace manifests. A compatible update is
// already covered by the published caret range. The protocols expose dependency types and re-exports,
// so an incompatible change propagates through the public API too.
export function planReleases(
  commit: string,
  packages: PackageSpec[],
  previous: Record<string, string>,
  changes: Record<string, Change[]>,
): ReleasePlan {
  const versions: Record<string, string> = {};
  const releases: Release[] = [];
  const visiting = new Set<string>();
  function visit(name: string) {
    if (versions[name]) {
      return;
    }
    const spec = packages.find((candidate) => candidate.name === name);
    if (!spec || visiting.has(name)) {
      throw new Error(`Unknown or circular public dependency: ${name}`);
    }
    visiting.add(name);
    const notes = new Set<string>();
    let level = -1;
    for (const change of changes[name] ?? []) {
      const increment = incrementFor(change);
      if (!increment) {
        continue;
      }
      level = Math.max(level, increments.indexOf(increment));
      const reference = change.number ? ` (#${change.number})` : '';
      notes.add(`${increment === 'major' ? 'Breaking — ' : ''}${change.title}${reference}`);
    }
    for (const dependency of spec.dependencies) {
      visit(dependency);
      if (!previous[dependency] || major(versions[dependency]) !== major(previous[dependency])) {
        level = Math.max(level, previous[dependency] ? increments.indexOf('major') : 0);
        notes.add(`Update ${dependency} to ^${versions[dependency]}`);
      }
    }
    visiting.delete(name);
    const base = previous[name];
    if (base && level < 0) {
      versions[name] = base;
      return;
    }
    const version = base ? inc(base, increments[level]) : spec.initial;
    if (!version) {
      throw new Error(`Invalid base version for ${name}`);
    }
    versions[name] = version;
    releases.push({
      name,
      version,
      tag: tagPrefix(name) + version,
      notes: base ? [...notes] : ['Initial npm release'],
    });
  }
  for (const spec of packages) {
    visit(spec.name);
  }
  return { commit, versions, releases };
}

export function releasePaths(name: string) {
  const roots =
    name === mcpName ? ['packages/mcp', 'packages/shared/public-api'] : [`packages/shared/${name.split('/')[1]}`];
  return [
    ...roots.flatMap((root) => [`${root}/src`, `${root}/package.json`]),
    ...(name === mcpName
      ? [
          'packages/mcp/drizzle',
          'packages/mcp/README.md',
          'packages/mcp/scripts/package.mjs',
          'packages/mcp/scripts/release-manifest.mjs',
          'LICENSE',
        ]
      : [
          'scripts/lib/pack-ble.ts',
          ...['test-vectors.json', 'docs', 'README.md', 'LICENSE', 'tsconfig.json'].map(
            (file) => roots[0] + '/' + file,
          ),
        ]),
    ':(exclude,glob)**/__tests__/**',
    ':(exclude,glob)**/*.test.*',
    ':(exclude,glob)**/*.spec.*',
  ];
}

type AssociatedPull = Change & {
  mergedAt: string | null;
  lastEditedAt: string | null;
  baseRefName: string;
  mergeCommit: { oid: string } | null;
  timelineItems: { nodes: { createdAt: string; previousTitle: string }[]; pageInfo: { hasNextPage: boolean } };
};

export function mergedChange(sha: string, pulls: AssociatedPull[], fallback: Change): Change {
  const merged = pulls.filter((pull) => pull.mergedAt && pull.baseRefName === 'main');
  const match = merged.find((pull) => pull.mergeCommit?.oid === sha) ?? merged[0];
  if (!match?.mergedAt) {
    return fallback;
  }
  if (match.timelineItems.pageInfo.hasNextPage) {
    throw new Error('Incomplete PR title history for ' + sha);
  }
  // The first rename after merge carries the title in effect at merge time.
  // Ignore later edits to the PR description, using immutable commit trailers.
  const mergedAt = match.mergedAt;
  const rename = match.timelineItems.nodes.find((event) => event.createdAt > mergedAt);
  return {
    title: rename?.previousTitle ?? match.title,
    body: match.lastEditedAt && match.lastEditedAt > mergedAt ? fallback.body : match.body,
    number: match.number,
  };
}
