import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { assertFixturePrivacy, fixturePrivacyCounts } from '../lib/screenshot-fixture-privacy';
import {
  readFixtureSnapshotReference,
  ensureScreenshotFixtures,
  snapshotHash,
} from '../lib/screenshot-fixture-snapshot';
import {
  findUnpseudonymisedPersonFields,
  graphqlFixtureKey,
  pseudonymiseResponse,
  type ScreenshotFixtureManifest,
} from '../lib/screenshot-fixtures';

describe('recorded fixture privacy', () => {
  it('rewrites and verifies actors independently of approved people on the same object', () => {
    const options = { ownUserId: 'test' };
    const row = {
      userId: 'test',
      actorId: 'other',
      actorDisplayName: 'Marker',
      actorAvatarUrl: 'https://example.invalid/marker',
    };
    expect(findUnpseudonymisedPersonFields(row, options)).toHaveLength(2);
    const { response } = pseudonymiseResponse(row, options);
    expect(response).toMatchObject({ actorAvatarUrl: null, actorDisplayName: expect.not.stringContaining('Marker') });
    expect(findUnpseudonymisedPersonFields(response, options)).toEqual([]);
    expect(fixturePrivacyCounts(response, { accountUserId: 'test' }).unapproved).toBe(1);
  });
  it('counts nested activity, orphan actors, variables and free text without reporting payloads', () => {
    const fixture = {
      variables: { userIds: ['other'] },
      response: [
        { user: { id: 'other' }, description: 'Marker' },
        { actorDisplayName: 'Marker' },
        { userId: 'other', attemptCount: 2, comment: 'Marker' },
        { actorId: 'test', notes: 'Marker' },
      ],
    };
    expect(fixturePrivacyCounts(fixture, { accountUserId: 'test' })).toEqual({
      unapproved: 4,
      attributedEvents: 1,
      freeText: 3,
    });
  });
  it('checks every tracked overlay and allows only the reviewed synthetic accounts', () => {
    const reference = readFixtureSnapshotReference().overlay!;
    const path = resolve(import.meta.dirname, '../..', reference.path);
    expect(readdirSync(dirname(path)).filter((name) => name.endsWith('.gz'))).toEqual([basename(path)]);
    const { files } = JSON.parse(gunzipSync(readFileSync(path)).toString()) as { files: Record<string, string> };
    const manifest = JSON.parse(Buffer.from(files['manifest.json'], 'base64').toString()) as ScreenshotFixtureManifest;
    expect(manifest.accountEmail === 'test@boardsesh.com').toBe(true);
    expect(manifest.accountUserId === '00000000-0000-4000-8000-000000000001').toBe(true);
    expect(JSON.stringify(manifest.approvedTestUserIds) === '["00000000-0000-4000-8000-000000000002"]').toBe(true);
    for (const [file, encoded] of Object.entries(files)) {
      if (file.startsWith('graphql/')) {
        assertFixturePrivacy(JSON.parse(Buffer.from(encoded, 'base64').toString()), manifest);
      }
    }
  });
  it('replays only approved events with matching request keys after projection', async () => {
    const directory = await ensureScreenshotFixtures();
    const manifest = JSON.parse(readFileSync(resolve(directory, 'manifest.json'), 'utf8')) as ScreenshotFixtureManifest;
    for (const entry of manifest.graphql) {
      const fixture = JSON.parse(readFileSync(resolve(directory, entry.file), 'utf8'));
      expect(fixturePrivacyCounts(fixture, manifest).attributedEvents, entry.operationName).toBe(0);
      const key = graphqlFixtureKey(fixture, (text) => snapshotHash(Buffer.from(text)));
      expect(
        key.variablesHash === entry.variablesHash && entry.variablesHash === fixture.variablesHash,
        entry.operationName,
      ).toBe(true);
      if (
        [
          'GetCrewFeed',
          'GetFollowingClimbAscents',
          'GetSessionGroupedFeed',
          'GetSessionDetail',
          'GetUserTicks',
          'GetUserAscentsFeed',
          'BoardPresenceStats',
        ].includes(entry.operationName)
      ) {
        assertFixturePrivacy(fixture, manifest);
      }
    }
  });
});
