import { createHash } from 'node:crypto';
import {
  pseudonymiseResponse,
  graphqlFixtureKey,
  staticFixtureKey,
  type GraphqlFixtureFile,
  type ScreenshotFixtureManifest,
} from './screenshot-fixtures';

// One immutable input only. Never use this migration to approve new recordings.
export const LEGACY_SHARED_SHA = '03ddb626f41d3627f587f3bff1686e2d0cc098630973d14a730f348dfe546ed1';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export function projectLegacyReplay(files: ReadonlyMap<string, Buffer>): Map<string, Buffer> {
  const original = JSON.parse(files.get('manifest.json')!.toString()) as ScreenshotFixtureManifest;
  const approved = [original.accountUserId, ...(original.approvedTestUserIds ?? [])];
  const replacements = new Map(approved.map((id, index) => [id, `00000000-0000-4000-8000-00000000000${index + 1}`]));
  const aliases = (raw: string) => {
    for (const [source, alias] of replacements) {
      raw = raw.replaceAll(source, alias);
    }
    return raw;
  };
  const manifest = JSON.parse(aliases(JSON.stringify(original))) as ScreenshotFixtureManifest;
  const result = new Map<string, Buffer>();
  const removed = new Set<string>();
  const recordings = original.graphql.map(
    (entry) => JSON.parse(files.get(entry.file)!.toString()) as GraphqlFixtureFile,
  );
  for (const fixture of recordings) {
    const response = fixture.response as {
      data?: {
        sessionGroupedFeed?: {
          sessions: { ownerUserId: string; sessionId: string }[];
          cursor: string | null;
          hasMore: boolean;
        };
      };
    };
    const feed = response.data?.sessionGroupedFeed;
    if (feed) {
      feed.sessions = feed.sessions.filter((session) => {
        if (approved.includes(session.ownerUserId)) {
          return true;
        }
        removed.add(session.sessionId);
        return false;
      });
      if (!feed.sessions.length) {
        feed.cursor = null;
        feed.hasMore = false;
      }
    }
  }
  // The pinned recording also includes unrelated playlist and board owners.
  // Keep joins stable without reusing their production account IDs.
  let nextOwner = 0;
  for (const fixture of recordings) {
    JSON.stringify(fixture.response, (key, field: unknown) => {
      if (
        ['ownerId', 'creatorId', 'userId'].includes(key) &&
        typeof field === 'string' &&
        field &&
        !replacements.has(field)
      ) {
        replacements.set(field, `00000000-0000-4000-9000-${String(++nextOwner).padStart(12, '0')}`);
      }
      return field;
    });
  }
  for (const [index, fixture] of recordings.entries()) {
    const clean = JSON.parse(
      aliases(
        JSON.stringify(fixture, (key, field: unknown) => {
          if (key === 'comment' || key === 'notes') {
            return null;
          }
          if (key === 'message') {
            return 'Recorded error';
          }
          if (
            Array.isArray(field) &&
            ['entityIds', 'sessionIds', 'bulkVoteSummaries', 'sessionWorkoutHeadlines'].includes(key)
          ) {
            return field.filter(
              (item) => !removed.has(typeof item === 'string' ? item : (item.entityId ?? item.sessionId)),
            );
          }
          return field;
        }),
      ),
    ) as GraphqlFixtureFile;
    clean.response = pseudonymiseResponse(clean.response, {
      ownUserId: manifest.accountUserId,
      approvedTestUserIds: manifest.approvedTestUserIds,
    }).response;
    const entry = manifest.graphql[index];
    if (
      clean.operationName === 'GetBulkVoteSummaries' &&
      !(clean.variables as { input: { entityIds: string[] } }).input.entityIds.length
    ) {
      continue;
    }
    if (JSON.stringify(clean.variables) !== JSON.stringify(fixture.variables)) {
      const { variablesHash } = graphqlFixtureKey(clean, hash);
      entry.variablesHash = clean.variablesHash = variablesHash;
      entry.file = `graphql/${entry.operationName}/${variablesHash.slice(0, 16)}.json`;
    }
    if (result.has(entry.file)) {
      throw new Error('Legacy replay key collision ' + entry.operationName);
    }
    result.set(entry.file, Buffer.from(JSON.stringify(clean)));
  }
  for (const [index, asset] of manifest.static.entries()) {
    const source = original.static[index];
    if (source.path !== asset.path) {
      asset.file = `static/${staticFixtureKey(asset.path, new URLSearchParams(asset.query), hash)}.jpg`;
    }
    result.set(asset.file, files.get(source.file)!);
  }
  manifest.graphql = manifest.graphql.filter((entry) => result.has(entry.file));
  result.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  return result;
}
