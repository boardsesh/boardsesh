/// <reference types="node" />

// The fixture contract itself: how a request becomes a key, what a manifest has
// to look like to be trusted, and the log grammar the capture gate reads. Every
// one of these is a silent-failure guard — a key that shifts with whitespace
// re-records the world on a formatter run, and a manifest field the validator
// skips is a fixture set that half-replays.

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  FIXTURE_SIZE_NOTE_BYTES,
  IGNORED_VARIABLE_PATHS,
  MISS_VARIABLES_LOG_LIMIT,
  collectBatchItems,
  findScreenshotBackendNotes,
  REDACTED_PER_RUN_VALUE,
  RE_RECORD_COMMAND,
  SCREENSHOT_BACKEND_LOG_PREFIX,
  canonicalJson,
  emptyManifest,
  finalizeRecordingFrozenNow,
  findScreenshotBackendProblems,
  findSensitiveVariableKeys,
  fixtureSizeNote,
  formatMissVariables,
  formatScreenshotBackendLine,
  graphqlFixtureKey,
  findUnpseudonymisedPersonFields,
  isPseudonymDisplayName,
  legacyScreenshotJoinVariables,
  normalizeDocument,
  replayCompatibleFixtureResponse,
  SESSION_REST_CADENCE_SELECTION,
  type GraphqlFixtureFile,
  pseudonymDisplayName,
  pseudonymHandle,
  pseudonymiseResponse,
  PSEUDONYM_ADJECTIVES,
  PSEUDONYM_EMAIL_DOMAIN,
  PSEUDONYM_HANDLE_PATTERN,
  PSEUDONYM_NOUNS,
  parseScreenshotBackendLogLine,
  redactIgnoredVariablePaths,
  resolveOperationName,
  sortManifestEntries,
  sortedQueryString,
  staticFixtureKey,
  stripIgnoredVariablePaths,
  validateScreenshotFixtureManifest,
  variantCountNote,
  type ScreenshotBackendLogLine,
  type ScreenshotFixtureManifest,
} from '../lib/screenshot-fixtures';

it('replays a guarded join only against the same positional board and unchanged selection', () => {
  const boardPath = 'kilter/8/25/26,27,28,29/35';
  const variables = { sessionId: 'crew', boardPath };
  const query =
    'mutation JoinSession($sessionId: ID!, $boardPath: String!) { joinSession(sessionId: $sessionId, boardPath: $boardPath) { id } }';
  const guarded = query
    .replace('String!)', 'String!, $expectedBoardPath: String)')
    .replace('boardPath: $boardPath)', 'boardPath: $boardPath, expectedBoardPath: $expectedBoardPath)');
  const response = { data: { joinSession: { id: 'crew' } } };
  const fixture: GraphqlFixtureFile = {
    formatVersion: 1,
    ...graphqlFixtureKey({ operationName: 'JoinSession', query, variables }, sha256Hex),
    query,
    variables,
    response,
    recordedAt: '2026-09-08T09:00:00Z',
    status: 200,
    upstream: 'https://ws.boardsesh.com',
  };

  expect(legacyScreenshotJoinVariables({ ...variables, expectedBoardPath: `/${boardPath}` })).toEqual(variables);
  expect(legacyScreenshotJoinVariables({ ...variables, expectedBoardPath: `${boardPath}/30` })).toBeNull();
  expect(
    legacyScreenshotJoinVariables({ ...variables, boardPath: '/b/wall/35', expectedBoardPath: '/b/wall/35' }),
  ).toBeNull();
  expect(replayCompatibleFixtureResponse(guarded, fixture)).toEqual({ response });
  expect(replayCompatibleFixtureResponse(guarded.replace('{ id }', '{ id name }'), fixture)).toBeNull();
});

const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

function validManifest(): ScreenshotFixtureManifest {
  return {
    formatVersion: 1,
    recordedAt: '2026-09-08T09:00:00Z',
    frozenNow: '2026-09-08T09:00:00Z',
    upstream: 'https://ws.boardsesh.com',
    accountEmail: 'shots@boardsesh.com',
    accountUserId: '11111111-2222-3333-4444-555555555555',
    flow: 'app-store',
    graphql: [
      {
        operationName: 'SyncTicks',
        documentHash: 'a'.repeat(64),
        variablesHash: 'b'.repeat(64),
        file: 'graphql/x.json',
      },
    ],
    static: [
      {
        path: '/static/avatars/marco.jpg',
        query: 'size=128&v=3',
        file: 'static/deadbeefdeadbeef.jpg',
        contentType: 'image/jpeg',
        bytes: 4096,
      },
    ],
  };
}

describe('finalizeRecordingFrozenNow', () => {
  it('bumps the floor past the newest response, by at least a second', () => {
    // A 20-minute-long shard: the floor was minted at the start, but the last
    // response lands well after it.
    const result = finalizeRecordingFrozenNow('2026-09-08T13:07:50Z', [
      '2026-09-08T13:10:00.000Z',
      '2026-09-08T13:18:23.456Z',
      '2026-09-08T13:12:00.000Z',
    ]);
    expect(Date.parse(result)).toBeGreaterThan(Date.parse('2026-09-08T13:18:24.456Z'));
    // Whole seconds only, like every other frozenNow.
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('keeps the floor unchanged when every response predates it', () => {
    const result = finalizeRecordingFrozenNow('2026-09-08T13:07:50Z', ['2026-09-08T13:00:00Z', '2026-09-08T13:07:49Z']);
    expect(result).toBe('2026-09-08T13:07:50Z');
  });

  it('keeps the floor unchanged with no responses at all (record mode, nothing hit yet)', () => {
    expect(finalizeRecordingFrozenNow('2026-09-08T13:07:50Z', [])).toBe('2026-09-08T13:07:50Z');
  });

  it('keeps the floor unchanged when a response lands exactly on it', () => {
    expect(finalizeRecordingFrozenNow('2026-09-08T13:07:50Z', ['2026-09-08T13:07:50.000Z'])).toBe(
      '2026-09-08T13:07:50Z',
    );
  });

  it('guarantees at least a full second of margin even off a whole-second response', () => {
    const result = finalizeRecordingFrozenNow('2026-09-08T13:07:50Z', ['2026-09-08T13:09:00.000Z']);
    expect(Date.parse(result) - Date.parse('2026-09-08T13:09:00.000Z')).toBeGreaterThanOrEqual(1000);
  });
});

describe('normalizeDocument', () => {
  it('collapses every whitespace run to a single space and trims', () => {
    expect(normalizeDocument('\n  query Foo {\n    bar\n  }\n')).toBe('query Foo { bar }');
  });

  it('makes a reformatted document identical to the original', () => {
    const compact = 'query Foo($id: ID!) { climb(id: $id) { uuid name } }';
    const reflowed = `query Foo($id: ID!) {\n\tclimb(id: $id) {\n\t\tuuid\n\t\tname\n\t}\n}`;
    expect(normalizeDocument(reflowed)).toBe(normalizeDocument(compact));
  });
});

describe('board wall-device replay compatibility', () => {
  const sprayImport = 'sprayImport { wallUuid versionId detectionId stage queuePosition retryAt resetOfWallUuid }';
  const fixture = (operationName: string, query: string, data: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName,
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query,
    variables: {},
    response: { data },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('answers false beside every recorded hasLeds, without mutating the recording', () => {
    const legacy = 'query GetGymBoardsForSwitcher { gymBoards { boards { uuid hasLeds } } }';
    const current = 'query GetGymBoardsForSwitcher { gymBoards { boards { uuid hasLeds litByWallDevice } } }';
    const recorded = fixture('GetGymBoardsForSwitcher', legacy, {
      gymBoards: {
        boards: [
          { uuid: 'one', hasLeds: true },
          { uuid: 'two', hasLeds: false },
        ],
      },
    });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          gymBoards: {
            boards: [
              { uuid: 'one', hasLeds: true, litByWallDevice: false },
              { uuid: 'two', hasLeds: false, litByWallDevice: false },
            ],
          },
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('composes with the manufacturer-board sprayImport adapter', () => {
    const legacy = 'query GetBoard { board { uuid boardType hasLeds } }';
    const current = `query GetBoard { board { ${sprayImport} uuid boardType hasLeds litByWallDevice } }`;
    const recorded = fixture('GetBoard', legacy, { board: { uuid: 'board', boardType: 'kilter', hasLeds: true } });
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          board: { uuid: 'board', boardType: 'kilter', hasLeds: true, sprayImport: null, litByWallDevice: false },
        },
      },
    });
  });

  it('refuses a recording that already holds the field, a stray copy, or any other change', () => {
    const legacy = 'query GetMyBoards { myBoards { boards { uuid hasLeds } } }';
    const current = 'query GetMyBoards { myBoards { boards { uuid hasLeds litByWallDevice } } }';
    const recordedWithField = fixture('GetMyBoards', legacy, {
      myBoards: { boards: [{ uuid: 'one', hasLeds: true, litByWallDevice: true }] },
    });
    expect(replayCompatibleFixtureResponse(current, recordedWithField)).toBeNull();
    const recorded = fixture('GetMyBoards', legacy, { myBoards: { boards: [{ uuid: 'one', hasLeds: true }] } });
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid litByWallDevice'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid name'), recorded)).toBeNull();
    const otherOperation = fixture('GetClimb', 'query GetClimb { climb { hasLeds } }', { climb: { hasLeds: true } });
    expect(
      replayCompatibleFixtureResponse('query GetClimb { climb { hasLeds litByWallDevice } }', otherOperation),
    ).toBeNull();
  });
});

describe('board staff-action replay compatibility', () => {
  const sprayImport = 'sprayImport { wallUuid versionId detectionId stage queuePosition retryAt resetOfWallUuid }';
  const fixture = (operationName: string, query: string, data: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName,
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query,
    variables: {},
    response: { data },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('answers false for both beside every recorded board, without mutating the recording', () => {
    const legacy = 'query GetGymBoardsForSwitcher { gymBoards { uuid hasLeds litByWallDevice canEdit hideLocation } }';
    const current =
      'query GetGymBoardsForSwitcher { gymBoards { uuid hasLeds litByWallDevice canEdit canDelete canRemoveFromGym hideLocation } }';
    const recorded = fixture('GetGymBoardsForSwitcher', legacy, {
      gymBoards: [
        { uuid: 'one', hasLeds: true, litByWallDevice: false, canEdit: true, hideLocation: false },
        { uuid: 'two', hasLeds: false, litByWallDevice: false, canEdit: false, hideLocation: false },
      ],
    });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          gymBoards: [
            {
              uuid: 'one',
              hasLeds: true,
              litByWallDevice: false,
              canEdit: true,
              hideLocation: false,
              canDelete: false,
              canRemoveFromGym: false,
            },
            {
              uuid: 'two',
              hasLeds: false,
              litByWallDevice: false,
              canEdit: false,
              hideLocation: false,
              canDelete: false,
              canRemoveFromGym: false,
            },
          ],
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('composes with the wall-device and sprayImport adapters', () => {
    const legacy = 'query GetMyBoards { myBoards { boards { uuid boardType hasLeds canEdit isPinnedByMe boardId } } }';
    const current = `query GetMyBoards { myBoards { boards { ${sprayImport} uuid boardType hasLeds litByWallDevice canEdit isPinnedByMe canDelete canRemoveFromGym boardId } } }`;
    const recorded = fixture('GetMyBoards', legacy, {
      myBoards: {
        boards: [{ uuid: 'one', boardType: 'kilter', hasLeds: true, canEdit: true, isPinnedByMe: false, boardId: 7 }],
      },
    });
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          myBoards: {
            boards: [
              {
                uuid: 'one',
                boardType: 'kilter',
                hasLeds: true,
                litByWallDevice: false,
                canEdit: true,
                isPinnedByMe: false,
                boardId: 7,
                sprayImport: null,
                canDelete: false,
                canRemoveFromGym: false,
              },
            ],
          },
        },
      },
    });
  });

  it('refuses a recording that already holds either field, a lone or stray copy, or any other change', () => {
    const legacy = 'query GetBoard { board { uuid canEdit isPinnedByMe } }';
    const current = 'query GetBoard { board { uuid canEdit isPinnedByMe canDelete canRemoveFromGym } }';
    const recordedWithField = fixture('GetBoard', legacy, {
      board: { uuid: 'one', canEdit: true, isPinnedByMe: false, canDelete: true },
    });
    expect(replayCompatibleFixtureResponse(current, recordedWithField)).toBeNull();
    const recorded = fixture('GetBoard', legacy, { board: { uuid: 'one', canEdit: true, isPinnedByMe: false } });
    expect(replayCompatibleFixtureResponse(current, recorded)).not.toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid canDelete'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace(' canRemoveFromGym', ''), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid name'), recorded)).toBeNull();
    const otherOperation = fixture('GetClimb', 'query GetClimb { climb { canEdit } }', { climb: { canEdit: true } });
    expect(
      replayCompatibleFixtureResponse(
        'query GetClimb { climb { canEdit canDelete canRemoveFromGym } }',
        otherOperation,
      ),
    ).toBeNull();
  });
});

describe('board report-flag replay compatibility', () => {
  const fixture = (operationName: string, query: string, data: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName,
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query,
    variables: {},
    response: { data },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('answers null for both beside every recorded board, composed with the staff-action pair', () => {
    const legacy = 'query GetMyBoards { myBoards { boards { uuid hasLeds litByWallDevice canEdit isPinnedByMe } } }';
    const current =
      'query GetMyBoards { myBoards { boards { uuid hasLeds litByWallDevice canEdit isPinnedByMe canDelete canRemoveFromGym openReportCount viewerHasOpenReport } } }';
    const recorded = fixture('GetMyBoards', legacy, {
      myBoards: {
        boards: [{ uuid: 'one', hasLeds: true, litByWallDevice: false, canEdit: true, isPinnedByMe: false }],
      },
    });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          myBoards: {
            boards: [
              {
                uuid: 'one',
                hasLeds: true,
                litByWallDevice: false,
                canEdit: true,
                isPinnedByMe: false,
                canDelete: false,
                canRemoveFromGym: false,
                openReportCount: null,
                viewerHasOpenReport: null,
              },
            ],
          },
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it("answers null for both on the gym page's switcher roster, after the staff-action pair", () => {
    const legacy = 'query GetGymBoardsForSwitcher { gymBoards { uuid hasLeds litByWallDevice canEdit hideLocation } }';
    const current =
      'query GetGymBoardsForSwitcher { gymBoards { uuid hasLeds litByWallDevice canEdit canDelete canRemoveFromGym openReportCount viewerHasOpenReport hideLocation } }';
    const recorded = fixture('GetGymBoardsForSwitcher', legacy, {
      gymBoards: [{ uuid: 'one', hasLeds: true, litByWallDevice: false, canEdit: false, hideLocation: false }],
    });
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          gymBoards: [
            {
              uuid: 'one',
              hasLeds: true,
              litByWallDevice: false,
              canEdit: false,
              hideLocation: false,
              canDelete: false,
              canRemoveFromGym: false,
              openReportCount: null,
              viewerHasOpenReport: null,
            },
          ],
        },
      },
    });
  });

  it('refuses a recording that already holds either field, a lone copy, or any other change', () => {
    const legacy = 'query GetBoard { board { uuid canEdit isPinnedByMe canDelete canRemoveFromGym } }';
    const current =
      'query GetBoard { board { uuid canEdit isPinnedByMe canDelete canRemoveFromGym openReportCount viewerHasOpenReport } }';
    const recorded = fixture('GetBoard', legacy, {
      board: { uuid: 'one', canEdit: true, isPinnedByMe: false, canDelete: true, canRemoveFromGym: false },
    });
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          board: {
            uuid: 'one',
            canEdit: true,
            isPinnedByMe: false,
            canDelete: true,
            canRemoveFromGym: false,
            openReportCount: null,
            viewerHasOpenReport: null,
          },
        },
      },
    });
    const recordedWithField = fixture('GetBoard', legacy, {
      board: {
        uuid: 'one',
        canEdit: true,
        isPinnedByMe: false,
        canDelete: true,
        canRemoveFromGym: false,
        openReportCount: 2,
      },
    });
    expect(replayCompatibleFixtureResponse(current, recordedWithField)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace(' viewerHasOpenReport', ''), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid openReportCount'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid name'), recorded)).toBeNull();
  });
});

describe('legacy manufacturer-board replay compatibility', () => {
  const selection = 'sprayImport { wallUuid versionId detectionId stage queuePosition retryAt resetOfWallUuid }';
  const legacy = 'query GetBoard { board { uuid boardType } }';
  const current = `query GetBoard { board { ${selection} uuid boardType } }`;
  const fixture = (board: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'GetBoard',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: {},
    response: { data: { board } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });
  it('supplies only known-null spray status without mutating the recording', () => {
    const recorded = fixture({ uuid: 'board', boardType: 'kilter' });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: { data: { board: { uuid: 'board', boardType: 'kilter', sprayImport: null } } },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });
  it.each([{ boardType: 'spray' }, { uuid: 'unknown' }, { boardType: 'kilter', sprayImport: { stage: 'detecting' } }])(
    'refuses to invent spray state for %j',
    (board) => {
      expect(replayCompatibleFixtureResponse(current, fixture(board))).toBeNull();
    },
  );
  it('keeps unrelated fields and spray subfields subject to document drift checks', () => {
    const recorded = fixture({ boardType: 'kilter' });
    expect(
      replayCompatibleFixtureResponse(current.replace('uuid boardType', 'uuid boardType name'), recorded),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('versionId', 'newField'), recorded)).toBeNull();
  });
});

describe('legacy SessionUpdates replay compatibility', () => {
  const legacy =
    'subscription SessionUpdates($sessionId: ID!) { sessionUpdates(sessionId: $sessionId) { __typename ' +
    '... on SessionRosterSnapshot { users { id username } boardPath } ... on SessionEnded { reason } } }';
  const current = legacy.replace(
    '... on SessionEnded { reason } }',
    `... on SessionEnded { reason } ${SESSION_REST_CADENCE_SELECTION} }`,
  );
  const fixture = (sessionUpdates: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'SessionUpdates',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: { sessionId: 'session-1' },
    response: { data: { sessionUpdates } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('replays the recorded roster frame unchanged under the document with the rest clock member', () => {
    const recorded = fixture({ __typename: 'SessionRosterSnapshot', users: [], boardPath: 'kilter/8/25/26/35' });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({ response: recorded.response });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture({ __typename: 'SessionRosterSnapshot', users: [], boardPath: '' });
    expect(replayCompatibleFixtureResponse(current.replace('username', 'username avatarUrl'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('serverNow', 'serverTime'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy, recorded)).toBeNull();
  });

  it('refuses a recording that already holds a rest clock frame', () => {
    const recorded = fixture({ __typename: 'SessionRestCadenceChanged', revision: 1 });
    expect(replayCompatibleFixtureResponse(current, recorded)).toBeNull();
  });
});

describe('legacy GetSession replay compatibility (#6591)', () => {
  const SESSION_ID = 'session-1';
  const legacy =
    'query GetSession($sessionId: ID!) { session(sessionId: $sessionId) { id name isPublic startedAt users { id username } } }';
  const current = legacy.replace('isPublic startedAt', 'isPublic isPermanent startedAt');
  const recordedFixture = (operationName: string, query: string, variables: unknown, data: unknown) =>
    ({
      formatVersion: 1,
      operationName,
      documentHash: 'original-hash',
      variablesHash: 'variables',
      query,
      variables,
      response: { data },
      status: 200,
      recordedAt: '2026-01-01T00:00:00Z',
      upstream: 'https://example.test',
    }) satisfies GraphqlFixtureFile;
  const getSession = (session: unknown, sessionId = SESSION_ID) =>
    recordedFixture('GetSession', legacy, { sessionId }, { session });
  const joinSession = (joined: unknown, sessionId = SESSION_ID, operationName = 'JoinSession') =>
    recordedFixture(
      operationName,
      `mutation ${operationName}($sessionId: ID!, $boardPath: String!) { joinSession(sessionId: $sessionId, boardPath: $boardPath) { id isPermanent } }`,
      { sessionId, boardPath: 'kilter/8/25/26/40' },
      { joinSession: joined },
    );
  const evidence = (...fixtures: GraphqlFixtureFile[]) => ({ joinSessionFixtures: () => fixtures });
  // A session recorded before the document selected isPermanent, like the CPP sets'.
  const unrecorded = { id: SESSION_ID, name: 'Kilter crew', isPublic: false, startedAt: null, users: [] };
  const permanentJoin = joinSession({ id: SESSION_ID, isPermanent: true });

  it('replays a recording that already holds the server’s isPermanent unchanged, whatever a JoinSession says', () => {
    const recorded = getSession({ ...unrecorded, isPermanent: false });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded, evidence(permanentJoin))).toEqual({
      response: recorded.response,
    });
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({ response: recorded.response });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('fills a missing isPermanent from the same set’s JoinSession reply for that session, without mutating it', () => {
    const recorded = getSession(unrecorded);
    const bytes = JSON.stringify(recorded);
    expect(
      replayCompatibleFixtureResponse(current, recorded, evidence(joinSession({ id: SESSION_ID }), permanentJoin)),
    ).toEqual({ response: { data: { session: { ...unrecorded, isPermanent: true } } } });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it.each([
    ['no evidence at all', []],
    [
      'a JoinSession recorded under another session id',
      [joinSession({ id: SESSION_ID, isPermanent: true }, 'session-2')],
    ],
    ['a JoinSession reply that selected no isPermanent', [joinSession({ id: SESSION_ID })]],
    ['a JoinSession reply with a null isPermanent', [joinSession({ id: SESSION_ID, isPermanent: null })]],
    ['a JoinSession reply naming another session', [joinSession({ id: 'session-2', isPermanent: true })]],
    ['a null JoinSession reply', [joinSession(null)]],
    [
      'a JoinSession reply with no data (errors only)',
      [{ ...joinSession(null), response: { errors: [{ message: 'Session not found' }] } }],
    ],
    ['another operation’s reply', [joinSession({ id: SESSION_ID, isPermanent: true }, SESSION_ID, 'LeaveSession')]],
    ['JoinSession replies that disagree', [permanentJoin, joinSession({ id: SESSION_ID, isPermanent: false })]],
  ])('refuses to fill isPermanent from %s', (_label, fixtures) => {
    expect(replayCompatibleFixtureResponse(current, getSession(unrecorded), evidence(...fixtures))).toBeNull();
  });

  it('refuses a recording with no data, no session, a non-boolean isPermanent, or a session its variables do not name', () => {
    expect(
      replayCompatibleFixtureResponse(
        current,
        { ...getSession(unrecorded), response: { errors: [{ message: 'Session not found' }] } },
        evidence(permanentJoin),
      ),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(current, getSession(null), evidence(permanentJoin))).toBeNull();
    expect(
      replayCompatibleFixtureResponse(
        current,
        getSession({ ...unrecorded, isPermanent: null }),
        evidence(permanentJoin),
      ),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(
        current,
        getSession(unrecorded, 'session-2'),
        evidence(permanentJoin, joinSession({ id: 'session-2', isPermanent: true }, 'session-2')),
      ),
    ).toBeNull();
  });

  it('keeps every other GetSession document change subject to drift checks', () => {
    const recorded = getSession({ ...unrecorded, isPermanent: false });
    expect(replayCompatibleFixtureResponse(current.replace('name', 'name goal'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy.replace('name', 'name goal'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy, recorded)).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current.replace('isPermanent', 'isPermanent isPermanent'), recorded),
    ).toBeNull();
    // Spliced into another field's name rather than selected on its own.
    expect(replayCompatibleFixtureResponse(legacy.replace('name', 'nameisPermanent'), recorded)).toBeNull();
  });
});

describe('legacy DiscoverPlaylists replay compatibility', () => {
  const selection = 'gradeSummary { gradedClimbCount p10Difficulty p90Difficulty }';
  const legacy = 'query DiscoverPlaylists { discoverPlaylists { playlists { uuid name } hasMore } }';
  const current = `query DiscoverPlaylists { discoverPlaylists { playlists { uuid name ${selection} } hasMore } }`;
  const fixture = (playlists: unknown[]): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'DiscoverPlaylists',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: {},
    response: { data: { discoverPlaylists: { playlists, hasMore: false } } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('replays every recorded playlist with no grade band, without mutating the recording', () => {
    const recorded = fixture([
      { uuid: 'a', name: 'A' },
      { uuid: 'b', name: 'B' },
    ]);
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          discoverPlaylists: {
            playlists: [
              { uuid: 'a', name: 'A', gradeSummary: null },
              { uuid: 'b', name: 'B', gradeSummary: null },
            ],
            hasMore: false,
          },
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture([{ uuid: 'a', name: 'A' }]);
    expect(replayCompatibleFixtureResponse(current.replace('uuid name', 'uuid name color'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(current.replace('p90Difficulty', 'maxDifficulty'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy, recorded)).toBeNull();
  });

  it('refuses a recording that already carries a grade band', () => {
    const recorded = fixture([{ uuid: 'a', name: 'A', gradeSummary: { p10Difficulty: 16 } }]);
    expect(replayCompatibleFixtureResponse(current, recorded)).toBeNull();
  });
});

describe('DiscoverPlaylists recorded before primaryLayoutId', () => {
  const grades = 'gradeSummary { gradedClimbCount p10Difficulty p90Difficulty }';
  const oldest =
    'query DiscoverPlaylists { discoverPlaylists { playlists { uuid name isGeneratedRecommendation } hasMore } }';
  const withGrades = oldest.replace('isGeneratedRecommendation', `isGeneratedRecommendation ${grades}`);
  const current = withGrades.replace('isGeneratedRecommendation', 'primaryLayoutId isGeneratedRecommendation');
  const fixture = (query: string, playlists: unknown[]): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'DiscoverPlaylists',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query,
    variables: {},
    response: { data: { discoverPlaylists: { playlists, hasMore: false } } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('replays a recording that holds the grade band with no layout, without mutating it', () => {
    const recorded = fixture(withGrades, [
      { uuid: 'a', name: 'A', isGeneratedRecommendation: false, gradeSummary: null },
    ]);
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          discoverPlaylists: {
            playlists: [
              { uuid: 'a', name: 'A', isGeneratedRecommendation: false, gradeSummary: null, primaryLayoutId: null },
            ],
            hasMore: false,
          },
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('composes with the grade adapter for a recording older than both', () => {
    const recorded = fixture(oldest, [{ uuid: 'a', name: 'A', isGeneratedRecommendation: false }]);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          discoverPlaylists: {
            playlists: [
              { uuid: 'a', name: 'A', isGeneratedRecommendation: false, gradeSummary: null, primaryLayoutId: null },
            ],
            hasMore: false,
          },
        },
      },
    });
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture(withGrades, [{ uuid: 'a', name: 'A', isGeneratedRecommendation: false }]);
    expect(replayCompatibleFixtureResponse(current.replace('uuid name', 'uuid name color'), recorded)).toBeNull();
    expect(
      replayCompatibleFixtureResponse(
        current.replace('primaryLayoutId isGeneratedRecommendation', 'primaryLayoutId'),
        recorded,
      ),
    ).toBeNull();
  });

  it('refuses a recording that already carries the layout', () => {
    const recorded = fixture(withGrades, [
      { uuid: 'a', name: 'A', isGeneratedRecommendation: false, gradeSummary: null, primaryLayoutId: 1 },
    ]);
    expect(replayCompatibleFixtureResponse(current, recorded)).toBeNull();
  });
});

describe('legacy GetSmartPlaylist replay compatibility', () => {
  const legacy =
    'query GetSmartPlaylist($input: GetSmartPlaylistInput!) { smartPlaylist(input: $input) { meta { type } climbs { uuid } totalCount hasMore } }';
  const current = legacy.replace('totalCount hasMore', 'totalCount unfilteredCount hasMore');
  const fixture = (smartPlaylist: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'GetSmartPlaylist',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: { input: { type: 'RECOMMENDED_CROWD_FAVORITES', userId: 'screenshots' } },
    response: { data: { smartPlaylist } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('replays the recorded list with no unfiltered count, without mutating the recording', () => {
    const recorded = fixture({
      meta: { type: 'RECOMMENDED_CROWD_FAVORITES' },
      climbs: [{ uuid: 'c-1' }],
      totalCount: 1,
      hasMore: false,
    });
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: {
          smartPlaylist: {
            meta: { type: 'RECOMMENDED_CROWD_FAVORITES' },
            climbs: [{ uuid: 'c-1' }],
            totalCount: 1,
            unfilteredCount: null,
            hasMore: false,
          },
        },
      },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture({ meta: { type: 'FIVE_STARS' }, climbs: [], totalCount: 0, hasMore: false });
    expect(
      replayCompatibleFixtureResponse(current.replace('climbs { uuid }', 'climbs { uuid name }'), recorded),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy, recorded)).toBeNull();
  });

  it('refuses a recording that already carries the count, or holds no list', () => {
    expect(
      replayCompatibleFixtureResponse(
        current,
        fixture({ climbs: [], totalCount: 0, unfilteredCount: 4, hasMore: false }),
      ),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(current, fixture(null))).toBeNull();
  });
});

describe('historical climb controller identity replay', () => {
  const legacy = 'query GetClimb { climb { uuid frames boardType } }';
  const current = legacy.replace('uuid', 'uuid controllerRouteUuid');
  const recording = (boardType = 'kilter'): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'GetClimb',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: { boardName: boardType },
    response: { data: { climb: { uuid: 'c-1', frames: 'p1r12', boardType } } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });

  it('adds nullable controller identity without modifying recorded bytes', () => {
    const recorded = recording();
    const original = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: {
        data: { climb: { uuid: 'c-1', frames: 'p1r12', boardType: 'kilter', controllerRouteUuid: null } },
      },
    });
    expect(JSON.stringify(recorded)).toBe(original);
  });

  it('requires a genuine recording for Quantum identities', () => {
    expect(replayCompatibleFixtureResponse(current, recording('quantum'))).toBeNull();
  });

  it('keeps unrelated document changes detectable', () => {
    expect(replayCompatibleFixtureResponse(current.replace('frames', 'frames name'), recording())).toBeNull();
  });

  it('composes with the historical smart-playlist count adapter', () => {
    const recorded: GraphqlFixtureFile = {
      ...recording(),
      operationName: 'GetSmartPlaylist',
      query: 'query GetSmartPlaylist { smartPlaylist { climbs { uuid frames } totalCount hasMore } }',
      response: { data: { smartPlaylist: { climbs: [], totalCount: 0, hasMore: false } } },
    };
    const request = recorded.query
      .replace('uuid', 'uuid controllerRouteUuid')
      .replace('hasMore', 'unfilteredCount hasMore');
    expect(replayCompatibleFixtureResponse(request, recorded)).toEqual({
      response: { data: { smartPlaylist: { climbs: [], totalCount: 0, unfilteredCount: null, hasMore: false } } },
    });
  });
});

describe('legacy GetSessionWorkoutHeadlines replay compatibility (#7027)', () => {
  const legacy =
    'query GetSessionWorkoutHeadlines($sessionIds: [ID!]!) { sessionWorkoutHeadlines(sessionIds: $sessionIds) { sessionId userId mainKind mainTargetGrade secondMainKind blockCount extraMainBlocks } }';
  const current = legacy.replace('mainTargetGrade', 'mainTargetGrade mainTargetBoardType');
  const fixture = (sessionWorkoutHeadlines: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName: 'GetSessionWorkoutHeadlines',
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacy,
    variables: { sessionIds: ['s-1'] },
    response: { data: { sessionWorkoutHeadlines } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });
  const headline = {
    sessionId: 's-1',
    userId: 'u-1',
    mainKind: 'fourByFour',
    mainTargetGrade: '6b/V4',
    secondMainKind: null,
    blockCount: 3,
    extraMainBlocks: 0,
  };

  it('replays the recorded headlines with no board, without mutating the recording', () => {
    const recorded = fixture([headline]);
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: { data: { sessionWorkoutHeadlines: [{ ...headline, mainTargetBoardType: null }] } },
    });
    expect(replayCompatibleFixtureResponse(current, fixture([]))).toEqual({
      response: { data: { sessionWorkoutHeadlines: [] } },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture([headline]);
    // The field anywhere but straight after mainTargetGrade.
    expect(
      replayCompatibleFixtureResponse(legacy.replace('blockCount', 'blockCount mainTargetBoardType'), recorded),
    ).toBeNull();
    // Selected twice.
    expect(
      replayCompatibleFixtureResponse(current.replace('blockCount', 'blockCount mainTargetBoardType'), recorded),
    ).toBeNull();
    // The addition plus another change.
    expect(replayCompatibleFixtureResponse(current.replace(' extraMainBlocks', ''), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacy, recorded)).toBeNull();
  });

  it('refuses a recording that already carries the board, or holds no list', () => {
    expect(
      replayCompatibleFixtureResponse(current, fixture([{ ...headline, mainTargetBoardType: 'kilter' }])),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(current, fixture(null))).toBeNull();
  });
});

describe('legacy tick characteristics replay compatibility', () => {
  // A session's highlights and its grouped items are two tick levels in one
  // document, so the field is added twice.
  const legacyFor = (operationName: string) =>
    `query ${operationName}($id: ID!) { feed(id: $id) { ticks { uuid isNoMatch comment } ` +
    `groups { isNoMatch items { uuid isNoMatch comment } } } }`;
  const currentFor = (operationName: string) =>
    legacyFor(operationName).replaceAll('isNoMatch', 'isNoMatch characteristics');
  const fixture = (operationName: string, feed: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName,
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query: legacyFor(operationName),
    variables: { id: 'session-1' },
    response: { data: { feed } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });
  const recordedFeed = {
    ticks: [{ uuid: 't-1', isNoMatch: true, comment: '' }],
    groups: [{ isNoMatch: false, items: [{ uuid: 't-2', isNoMatch: false, comment: 'nice' }] }],
  };

  it.each(['GetSessionDetail', 'GetSessionGroupedFeed', 'GetUserGroupedAscentsFeed'])(
    '%s: replays every tick with null characteristics, without mutating the recording',
    (operationName) => {
      const recorded = fixture(operationName, recordedFeed);
      const bytes = JSON.stringify(recorded);
      expect(replayCompatibleFixtureResponse(currentFor(operationName), recorded)).toEqual({
        response: {
          data: {
            feed: {
              ticks: [{ uuid: 't-1', isNoMatch: true, characteristics: null, comment: '' }],
              groups: [
                {
                  isNoMatch: false,
                  characteristics: null,
                  items: [{ uuid: 't-2', isNoMatch: false, characteristics: null, comment: 'nice' }],
                },
              ],
            },
          },
        },
      });
      expect(JSON.stringify(recorded)).toBe(bytes);
    },
  );

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture('GetSessionDetail', recordedFeed);
    const current = currentFor('GetSessionDetail');
    expect(replayCompatibleFixtureResponse(current.replace('comment } }', 'comment frames } }'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(legacyFor('GetSessionDetail'), recorded)).toBeNull();
    // The field on only one tick level is not the shipped document.
    const partial = legacyFor('GetSessionDetail').replace('isNoMatch', 'isNoMatch characteristics');
    expect(replayCompatibleFixtureResponse(partial, recorded)).toBeNull();
  });

  it('refuses a recording that already carries characteristics, and other operations', () => {
    const withField = {
      ...recordedFeed,
      ticks: [{ uuid: 't-1', isNoMatch: true, characteristics: ['no_match'], comment: '' }],
    };
    expect(
      replayCompatibleFixtureResponse(currentFor('GetSessionDetail'), fixture('GetSessionDetail', withField)),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(currentFor('GetActivityFeed'), fixture('GetActivityFeed', recordedFeed)),
    ).toBeNull();
  });
});

describe('canonicalJson', () => {
  it('sorts object keys at every depth', () => {
    expect(canonicalJson({ zebra: 1, alpha: { yak: 2, bison: 3 } })).toBe('{"alpha":{"bison":3,"yak":2},"zebra":1}');
  });

  it('drops undefined properties so an omitted argument and an absent one match', () => {
    expect(canonicalJson({ limit: 10, cursor: undefined })).toBe(canonicalJson({ limit: 10 }));
  });

  it('keeps null, and keeps array order', () => {
    expect(canonicalJson({ setIds: [3, 1, 2], layoutId: null })).toBe('{"layoutId":null,"setIds":[3,1,2]}');
  });

  it('canonicalises objects nested inside arrays', () => {
    expect(canonicalJson([{ b: 1, a: 2 }])).toBe('[{"a":2,"b":1}]');
  });

  it('renders a bare undefined as null rather than nothing', () => {
    expect(canonicalJson(undefined)).toBe('null');
  });
});

describe('stripIgnoredVariablePaths', () => {
  it('documents only client-generated per-run values', () => {
    // The same APNs push token under all four names it is sent as: the two JS
    // operations and the two the Swift Live Activity module declares itself.
    expect(IGNORED_VARIABLE_PATHS).toEqual({
      RegisterActivityPushToken: ['token'],
      UnregisterActivityPushToken: ['token'],
      RegisterToken: ['token'],
      UnregisterToken: ['token'],
    });
  });

  it('removes a listed path without mutating the caller variables', () => {
    const variables = { token: 'device-abc', platform: 'ios' };
    expect(stripIgnoredVariablePaths('RegisterActivityPushToken', variables)).toEqual({ platform: 'ios' });
    expect(variables.token).toBe('device-abc');
  });

  it('tolerates a listed path the request never carried', () => {
    expect(stripIgnoredVariablePaths('RegisterActivityPushToken', { platform: 'ios' })).toEqual({ platform: 'ios' });
  });

  it('leaves operations with no ignore list untouched', () => {
    expect(stripIgnoredVariablePaths('SyncTicks', { token: 'kept' })).toEqual({ token: 'kept' });
  });

  it('walks a nested dot path, and leaves a request whose parent is missing alone', () => {
    // The shipped map has no nested path yet, so add one for the length of this
    // test — the walk itself is what needs covering, not today's entries.
    const mutableIgnorePaths = IGNORED_VARIABLE_PATHS as Record<string, readonly string[]>;
    mutableIgnorePaths.NestedOperation = ['input.deviceToken'];
    try {
      expect(stripIgnoredVariablePaths('NestedOperation', { input: { deviceToken: 'abc', platform: 'ios' } })).toEqual({
        input: { platform: 'ios' },
      });
      expect(stripIgnoredVariablePaths('NestedOperation', { input: null })).toEqual({ input: null });
      expect(stripIgnoredVariablePaths('NestedOperation', { other: 1 })).toEqual({ other: 1 });
    } finally {
      delete mutableIgnorePaths.NestedOperation;
    }
  });
});

describe('redactIgnoredVariablePaths', () => {
  it('replaces an ignored value in place, without mutating the caller variables', () => {
    const variables = { sessionId: 'session-1', token: 'apns-abc' };
    expect(redactIgnoredVariablePaths('RegisterToken', variables)).toEqual({
      sessionId: 'session-1',
      token: REDACTED_PER_RUN_VALUE,
    });
    expect(variables.token).toBe('apns-abc');
  });

  it('never invents a path the request did not carry', () => {
    expect(redactIgnoredVariablePaths('UnregisterToken', { sessionId: 'session-1' })).toEqual({
      sessionId: 'session-1',
    });
  });

  it('leaves operations with no ignore list untouched', () => {
    expect(redactIgnoredVariablePaths('SyncTicks', { token: 'kept' })).toEqual({ token: 'kept' });
  });

  it('redacts the bytes while the key still strips them, so replay matches across runs', () => {
    const query = 'mutation RegisterToken($sessionId: ID!, $token: String!) { registerToken(id: $sessionId) { ok } }';
    const recorded = { sessionId: 'session-1', token: 'apns-run-1' };
    const replayed = { sessionId: 'session-1', token: 'apns-run-2' };
    expect(graphqlFixtureKey({ operationName: 'RegisterToken', query, variables: replayed }, sha256Hex)).toEqual(
      graphqlFixtureKey({ operationName: 'RegisterToken', query, variables: recorded }, sha256Hex),
    );
    expect(redactIgnoredVariablePaths('RegisterToken', recorded)).not.toMatchObject({ token: 'apns-run-1' });
  });
});

describe('graphqlFixtureKey', () => {
  const query = 'query SyncTicks($cursor: SyncCursorInput) { syncTicks(cursor: $cursor) { documents } }';

  it('is stable when only the document whitespace changes', () => {
    const compact = graphqlFixtureKey({ operationName: 'SyncTicks', query, variables: { limit: 500 } }, sha256Hex);
    const reflowed = graphqlFixtureKey(
      { operationName: 'SyncTicks', query: `\n  ${query.replace(/ /g, '\n  ')}\n`, variables: { limit: 500 } },
      sha256Hex,
    );
    expect(reflowed.documentHash).toBe(compact.documentHash);
    expect(reflowed.variablesHash).toBe(compact.variablesHash);
  });

  it('moves the document hash when the selection set changes', () => {
    const before = graphqlFixtureKey({ operationName: 'SyncTicks', query, variables: {} }, sha256Hex);
    const after = graphqlFixtureKey(
      { operationName: 'SyncTicks', query: query.replace('documents', 'documents hasMore'), variables: {} },
      sha256Hex,
    );
    expect(after.documentHash).not.toBe(before.documentHash);
    // The variables did not move, so replay still finds the fixture — and can
    // then say "document-changed" rather than "no-fixture".
    expect(after.variablesHash).toBe(before.variablesHash);
  });

  it('is stable across variable key order and treats absent variables as {}', () => {
    const ordered = graphqlFixtureKey({ operationName: 'SyncTicks', query, variables: { a: 1, b: 2 } }, sha256Hex);
    const reordered = graphqlFixtureKey({ operationName: 'SyncTicks', query, variables: { b: 2, a: 1 } }, sha256Hex);
    expect(reordered.variablesHash).toBe(ordered.variablesHash);
    expect(graphqlFixtureKey({ operationName: 'SyncTicks', query }, sha256Hex).variablesHash).toBe(
      graphqlFixtureKey({ operationName: 'SyncTicks', query, variables: {} }, sha256Hex).variablesHash,
    );
  });

  it('ignores the push token but not the platform', () => {
    const base = { operationName: 'RegisterActivityPushToken', query: 'mutation RegisterActivityPushToken { ok }' };
    const first = graphqlFixtureKey({ ...base, variables: { token: 'run-1', platform: 'ios' } }, sha256Hex);
    const second = graphqlFixtureKey({ ...base, variables: { token: 'run-2', platform: 'ios' } }, sha256Hex);
    const other = graphqlFixtureKey({ ...base, variables: { token: 'run-2', platform: 'android' } }, sha256Hex);
    expect(second.variablesHash).toBe(first.variablesHash);
    expect(other.variablesHash).not.toBe(first.variablesHash);
  });
});

describe('findSensitiveVariableKeys', () => {
  it('finds a top-level key, case-insensitively', () => {
    expect(findSensitiveVariableKeys({ Password: 'hunter2' })).toEqual(['Password']);
    expect(findSensitiveVariableKeys({ SECRET: 'x' })).toEqual(['SECRET']);
  });

  it('walks nested objects and arrays to any depth', () => {
    expect(findSensitiveVariableKeys({ input: { auth: { token: 'abc' } } })).toEqual(['token']);
    expect(findSensitiveVariableKeys({ accounts: [{ password: 'a' }, { password: 'b' }] })).toEqual(['password']);
  });

  it('matches a snake_case-prefixed and a plural form', () => {
    expect(findSensitiveVariableKeys({ auth_token: 'abc' })).toEqual(['auth_token']);
    expect(findSensitiveVariableKeys({ credentials: {} })).toEqual(['credentials']);
  });

  it('exempts a key already holding the per-run redaction, but nothing else', () => {
    // The push-token mutations are recorded with their token replaced; only
    // that exact literal is exempt, so a real secret beside it still refuses.
    expect(findSensitiveVariableKeys({ sessionId: 'a', token: REDACTED_PER_RUN_VALUE })).toEqual([]);
    expect(findSensitiveVariableKeys({ token: REDACTED_PER_RUN_VALUE, password: 'hunter2' })).toEqual(['password']);
    expect(findSensitiveVariableKeys({ token: `${REDACTED_PER_RUN_VALUE} apns-abc` })).toEqual(['token']);
  });

  it('does not false-positive on a key that merely mentions one, like tokenCount', () => {
    expect(findSensitiveVariableKeys({ tokenCount: 3, credentialsExpiry: '2026-01-01', secretary: 'x' })).toEqual([]);
  });

  it('returns every distinct sensitive key, sorted, with no duplicates', () => {
    expect(findSensitiveVariableKeys({ password: 'a', nested: { password: 'b', token: 'c' } })).toEqual([
      'password',
      'token',
    ]);
  });

  it('is empty for variables with nothing sensitive, including null and primitives', () => {
    expect(findSensitiveVariableKeys({ limit: 10, cursor: null })).toEqual([]);
    expect(findSensitiveVariableKeys(null)).toEqual([]);
    expect(findSensitiveVariableKeys('just a string')).toEqual([]);
    expect(findSensitiveVariableKeys(undefined)).toEqual([]);
  });
});

describe('resolveOperationName', () => {
  it('prefers the explicit operationName field', () => {
    expect(resolveOperationName({ operationName: 'SyncTicks', query: 'query Other { ok }' })).toBe('SyncTicks');
  });

  it('falls back to the name declared in the document', () => {
    expect(resolveOperationName({ query: '\n  mutation SaveTick($input: SaveTickInput!) { ok }' })).toBe('SaveTick');
    expect(resolveOperationName({ query: 'subscription ClimbStatsUpdated { ok }' })).toBe('ClimbStatsUpdated');
  });

  it('is null for an anonymous document, an empty name, and a missing query', () => {
    expect(resolveOperationName({ query: '{ climbs { uuid } }' })).toBeNull();
    expect(resolveOperationName({ operationName: '', query: '{ ok }' })).toBeNull();
    expect(resolveOperationName({})).toBeNull();
  });

  it('rejects an operationName that is not a real GraphQL name, and falls back to the query', () => {
    // `graphqlFixturePath` builds a directory from this value, so a name like
    // this must never reach the return value — treated exactly like a missing
    // operationName, including falling back to a name the query itself declares.
    expect(resolveOperationName({ operationName: '../../escape', query: 'query Foo { ok }' })).toBe('Foo');
    expect(resolveOperationName({ operationName: '../../escape', query: '{ climbs { uuid } }' })).toBeNull();
    expect(resolveOperationName({ operationName: 'has space', query: '{ ok }' })).toBeNull();
    expect(resolveOperationName({ operationName: 'a/b', query: '{ ok }' })).toBeNull();
  });
});

describe('static keys', () => {
  it('sorts query parameters so parameter order cannot fork a key', () => {
    expect(sortedQueryString(new URLSearchParams('v=3&size=128'))).toBe('size=128&v=3');
    const first = staticFixtureKey('/static/avatars/a.jpg', new URLSearchParams('v=3&size=128'), sha256Hex);
    const second = staticFixtureKey('/static/avatars/a.jpg', new URLSearchParams('size=128&v=3'), sha256Hex);
    expect(second).toBe(first);
    expect(first).toHaveLength(16);
  });

  it('separates two paths that differ only in their query', () => {
    const small = staticFixtureKey('/static/avatars/a.jpg', new URLSearchParams('size=64'), sha256Hex);
    const large = staticFixtureKey('/static/avatars/a.jpg', new URLSearchParams('size=128'), sha256Hex);
    expect(large).not.toBe(small);
  });
});

describe('validateScreenshotFixtureManifest', () => {
  it('accepts only explicit unique test-account UUIDs and preserves the allowlist', () => {
    const approvedTestUserIds = ['33333333-3333-4333-8333-333333333333'];
    const result = validateScreenshotFixtureManifest({ ...validManifest(), approvedTestUserIds });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(sortManifestEntries(result.manifest).approvedTestUserIds).toEqual(approvedTestUserIds);
    }
    for (const invalid of [
      null,
      '*',
      ['*'],
      ['marco@example.com'],
      [12],
      [...approvedTestUserIds, ...approvedTestUserIds],
      [`${approvedTestUserIds[0]}\n`],
    ]) {
      expect(validateScreenshotFixtureManifest({ ...validManifest(), approvedTestUserIds: invalid })).toMatchObject({
        ok: false,
        reason: expect.stringContaining('approvedTestUserIds'),
      });
    }
  });

  it('accepts a complete manifest', () => {
    const result = validateScreenshotFixtureManifest(validManifest());
    expect(result.ok).toBe(true);
  });

  const capture = {
    sharedSessionId: '00000000-0000-4000-8000-000000000001',
    boards: ['The Cellar', 'Kilter Board Homewall', 'MoonBoard 2016'],
  };

  it('accepts optional replay capture metadata and preserves it while sorting', () => {
    const result = validateScreenshotFixtureManifest({ ...validManifest(), capture });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(sortManifestEntries(result.manifest).capture).toEqual(capture);
  });

  it('preserves the deterministic historical recap target', () => {
    const profileCapture = { ...capture, profileSessionId: '00000000-0000-4000-8000-000000000102' };
    const result = validateScreenshotFixtureManifest({ ...validManifest(), capture: profileCapture });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(sortManifestEntries(result.manifest).capture).toEqual(profileCapture);
    }
  });

  it.each([
    [null, 'capture must be an object'],
    [[], 'capture must be an object'],
    [{ ...capture, sharedSessionId: 'not-a-session-id' }, 'capture.sharedSessionId'],
    [{ ...capture, sharedSessionId: undefined }, 'capture.sharedSessionId'],
    [{ ...capture, sharedSessionId: `${capture.sharedSessionId}\n` }, 'capture.sharedSessionId'],
    [{ ...capture, profileSessionId: 'not-a-session' }, 'capture.profileSessionId'],
    [{ ...capture, profileSessionId: null }, 'capture.profileSessionId'],
    [{ ...capture, profileSessionId: `${capture.sharedSessionId}\n` }, 'capture.profileSessionId'],
    [{ ...capture, boards: 'The Cellar|Kilter Board Homewall' }, 'capture.boards'],
    [{ ...capture, boards: ['The Cellar'] }, 'capture.boards'],
    [{ ...capture, boards: ['The Cellar', ' '] }, 'capture.boards[1]'],
    [{ ...capture, boards: ['The Cellar', 12] }, 'capture.boards[1]'],
    [{ ...capture, boards: ['The Cellar', 'Kilter\nBoard'] }, 'capture.boards[1]'],
    [{ ...capture, boards: ['The Cellar', 'Kilter\u007fBoard'] }, 'capture.boards[1]'],
    [{ ...capture, boards: ['The Cellar', 'Kilter|Another board'] }, 'capture.boards[1]'],
  ])('rejects invalid capture metadata %j', (invalidCapture, reason) => {
    const result = validateScreenshotFixtureManifest({ ...validManifest(), capture: invalidCapture });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining(reason as string) });
  });

  const rejections: Array<[string, () => unknown, string]> = [
    ['a non-object', () => 'nope', 'manifest is not a JSON object'],
    ['a wrong formatVersion', () => ({ ...validManifest(), formatVersion: 2 }), 'formatVersion'],
    ['a missing recordedAt', () => ({ ...validManifest(), recordedAt: '' }), 'recordedAt'],
    ['a missing frozenNow', () => ({ ...validManifest(), frozenNow: undefined }), 'frozenNow'],
    ['a missing upstream', () => ({ ...validManifest(), upstream: 42 }), 'upstream'],
    ['a non-string accountEmail', () => ({ ...validManifest(), accountEmail: null }), 'accountEmail'],
    // Replay mints its synthetic jwt around this id, so a manifest without one
    // would sign the capture in as nobody.
    ['a missing accountUserId', () => ({ ...validManifest(), accountUserId: undefined }), 'accountUserId'],
    ['a non-string flow', () => ({ ...validManifest(), flow: 7 }), 'flow'],
    ['a non-array graphql', () => ({ ...validManifest(), graphql: {} }), 'graphql must be an array'],
    ['a non-array static', () => ({ ...validManifest(), static: {} }), 'static must be an array'],
    ['a graphql entry that is not an object', () => ({ ...validManifest(), graphql: ['x'] }), 'graphql[0]'],
    [
      'a graphql entry with no operationName',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], operationName: '' }] }),
      'graphql[0].operationName',
    ],
    [
      'a graphql entry with no documentHash',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], documentHash: undefined }] }),
      'graphql[0].documentHash',
    ],
    [
      'a graphql entry with no variablesHash',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], variablesHash: 5 }] }),
      'graphql[0].variablesHash',
    ],
    [
      'a graphql entry with no file',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], file: '' }] }),
      'graphql[0].file',
    ],
    [
      'a graphql entry whose file contains a ".." segment',
      () => ({
        ...validManifest(),
        graphql: [{ ...validManifest().graphql[0], file: 'graphql/../../escape.json' }],
      }),
      'graphql[0].file must not contain a ".." segment',
    ],
    [
      'a graphql entry whose file is an absolute path',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], file: '/etc/passwd' }] }),
      'graphql[0].file must not be an absolute path',
    ],
    [
      'a graphql entry whose file contains a backslash',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], file: 'graphql\\x.json' }] }),
      'graphql[0].file must not contain a backslash',
    ],
    [
      'a graphql entry whose file does not start with graphql/',
      () => ({ ...validManifest(), graphql: [{ ...validManifest().graphql[0], file: 'static/x.json' }] }),
      'graphql[0].file must start with "graphql/"',
    ],
    ['a static entry that is not an object', () => ({ ...validManifest(), static: [7] }), 'static[0]'],
    [
      'a static entry with no path',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], path: '' }] }),
      'static[0].path',
    ],
    [
      'a static entry with a non-string query',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], query: null }] }),
      'static[0].query',
    ],
    [
      'a static entry with no file',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], file: undefined }] }),
      'static[0].file',
    ],
    [
      'a static entry whose file contains a ".." segment',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], file: 'static/../../escape.jpg' }] }),
      'static[0].file must not contain a ".." segment',
    ],
    [
      'a static entry whose file does not start with static/',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], file: 'graphql/x.jpg' }] }),
      'static[0].file must start with "static/"',
    ],
    [
      'a static entry with no contentType',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], contentType: '' }] }),
      'static[0].contentType',
    ],
    [
      'a static entry with fractional bytes',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], bytes: 1.5 }] }),
      'static[0].bytes',
    ],
    [
      'a static entry with negative bytes',
      () => ({ ...validManifest(), static: [{ ...validManifest().static[0], bytes: -1 }] }),
      'static[0].bytes',
    ],
  ];

  it.each(rejections)('rejects %s and names the field', (_label, build, expectedReason) => {
    const result = validateScreenshotFixtureManifest(build());
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain(expectedReason);
  });
});

describe('emptyManifest / sortManifestEntries', () => {
  it('starts a recording from an empty, format-stamped manifest', () => {
    const manifest = emptyManifest({
      recordedAt: '2026-09-08T09:00:00Z',
      frozenNow: '2026-09-08T09:00:00Z',
      upstream: 'https://ws.boardsesh.com',
      accountEmail: '',
      accountUserId: '',
      flow: 'app-store',
    });
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.graphql).toEqual([]);
    expect(manifest.static).toEqual([]);
    expect(validateScreenshotFixtureManifest(manifest).ok).toBe(true);
  });

  it('orders graphql by operation then variables hash, and static by path then query', () => {
    const base = validManifest();
    const shuffled: ScreenshotFixtureManifest = {
      ...base,
      graphql: [
        { operationName: 'SyncTicks', documentHash: 'd', variablesHash: 'zz', file: 'graphql/SyncTicks/zz.json' },
        { operationName: 'Feed', documentHash: 'd', variablesHash: 'bb', file: 'graphql/Feed/bb.json' },
        { operationName: 'SyncTicks', documentHash: 'd', variablesHash: 'aa', file: 'graphql/SyncTicks/aa.json' },
      ],
      static: [
        { path: '/static/b.jpg', query: '', file: 'static/2.jpg', contentType: 'image/jpeg', bytes: 1 },
        { path: '/static/a.jpg', query: 'size=64', file: 'static/1.jpg', contentType: 'image/jpeg', bytes: 1 },
        { path: '/static/a.jpg', query: '', file: 'static/0.jpg', contentType: 'image/jpeg', bytes: 1 },
      ],
    };
    const sorted = sortManifestEntries(shuffled);
    expect(sorted.graphql.map((entry) => `${entry.operationName}/${entry.variablesHash}`)).toEqual([
      'Feed/bb',
      'SyncTicks/aa',
      'SyncTicks/zz',
    ]);
    expect(sorted.static.map((entry) => `${entry.path}?${entry.query}`)).toEqual([
      '/static/a.jpg?',
      '/static/a.jpg?size=64',
      '/static/b.jpg?',
    ]);
    // Non-destructive: re-recording must not shuffle the caller's own arrays.
    expect(shuffled.graphql[0].operationName).toBe('SyncTicks');
  });

  it('canonicalizes approved account order without mutating the original list or inventing an absent list', () => {
    const approvedTestUserIds = ['44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333'];
    const manifest = { ...validManifest(), approvedTestUserIds };
    const sorted = sortManifestEntries(manifest);
    expect(sorted.approvedTestUserIds).toEqual([...approvedTestUserIds].reverse());
    expect(sorted).toEqual(
      sortManifestEntries({ ...manifest, approvedTestUserIds: [...approvedTestUserIds].reverse() }),
    );
    expect(approvedTestUserIds[0]).toBe('44444444-4444-4444-8444-444444444444');
    expect(sortManifestEntries(validManifest())).not.toHaveProperty('approvedTestUserIds');
  });
});

describe('log grammar', () => {
  const grammarLines: Array<[string, ScreenshotBackendLogLine]> = [
    [
      'READY mode=replay port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=12 static=3',
      {
        event: 'ready',
        mode: 'replay',
        port: 8090,
        fixturesDir: '/tmp/fx',
        frozenNow: '2026-09-08T09:00:00Z',
        graphqlCount: 12,
        staticCount: 3,
      },
    ],
    [
      'HIT graphql SyncTicks 0123456789ab',
      {
        event: 'hit',
        kind: 'graphql',
        operationName: 'SyncTicks',
        hash12: '0123456789ab',
        composed: null,
        uncoveredCount: 0,
        uncoveredIds: [],
      },
    ],
    [
      'HIT graphql ClimbStatsForClimbs 0123456789ab composed=4',
      {
        event: 'hit',
        kind: 'graphql',
        operationName: 'ClimbStatsForClimbs',
        hash12: '0123456789ab',
        composed: 4,
        uncoveredCount: 0,
        uncoveredIds: [],
      },
    ],
    [
      'HIT graphql ClimbStatsForClimbs 0123456789ab composed=4 uncovered=2 ids=climb-y,climb-z',
      {
        event: 'hit',
        kind: 'graphql',
        operationName: 'ClimbStatsForClimbs',
        hash12: '0123456789ab',
        composed: 4,
        uncoveredCount: 2,
        uncoveredIds: ['climb-y', 'climb-z'],
      },
    ],
    [
      'HIT static /static/avatars/a.jpg?size=64',
      { event: 'hit', kind: 'static', subject: '/static/avatars/a.jpg?size=64' },
    ],
    ['HIT auth credentials', { event: 'hit', kind: 'auth', route: 'credentials' }],
    ['HIT auth refresh', { event: 'hit', kind: 'auth', route: 'refresh' }],
    [
      'MISS graphql SyncTicks 0123456789ab reason=no-fixture variables={"cursor":null}',
      {
        event: 'miss',
        kind: 'graphql',
        operationName: 'SyncTicks',
        hash12: '0123456789ab',
        reason: 'no-fixture',
        variables: '{"cursor":null}',
      },
    ],
    [
      'MISS graphql SyncTicks 0123456789ab reason=document-changed variables={}',
      {
        event: 'miss',
        kind: 'graphql',
        operationName: 'SyncTicks',
        hash12: '0123456789ab',
        reason: 'document-changed',
        variables: '{}',
      },
    ],
    [
      'MISS graphql anonymous 0123456789ab reason=anonymous-operation variables={}',
      {
        event: 'miss',
        kind: 'graphql',
        operationName: 'anonymous',
        hash12: '0123456789ab',
        reason: 'anonymous-operation',
        variables: '{}',
      },
    ],
    [
      'MISS graphql SyncTicks 0123456789ab reason=unreadable-fixture variables={}',
      {
        event: 'miss',
        kind: 'graphql',
        operationName: 'SyncTicks',
        hash12: '0123456789ab',
        reason: 'unreadable-fixture',
        variables: '{}',
      },
    ],
    [
      'DEFAULT graphql ProfileAdminFlag 0123456789ab',
      { event: 'default', operationName: 'ProfileAdminFlag', hash12: '0123456789ab' },
    ],
    ['MISS static /static/avatars/a.jpg', { event: 'miss', kind: 'static', subject: '/static/avatars/a.jpg' }],
    ['MISS route GET /api/v1/climbs', { event: 'miss', kind: 'route', method: 'GET', path: '/api/v1/climbs' }],
    [
      'MISS auth email=other@example.com expected=shots@boardsesh.com',
      { event: 'miss', kind: 'auth', email: 'other@example.com', expectedEmail: 'shots@boardsesh.com' },
    ],
    [
      'RECORDED graphql SyncTicks 0123456789ab -> graphql/SyncTicks/0123456789ab.json',
      {
        event: 'recorded',
        kind: 'graphql',
        operationName: 'SyncTicks',
        hash12: '0123456789ab',
        file: 'graphql/SyncTicks/0123456789ab.json',
      },
    ],
    [
      'RECORDED static /static/avatars/a.jpg?size=64 -> static/deadbeefdeadbeef.jpg',
      {
        event: 'recorded',
        kind: 'static',
        subject: '/static/avatars/a.jpg?size=64',
        file: 'static/deadbeefdeadbeef.jpg',
      },
    ],
    ['DUP graphql SyncTicks 0123456789ab', { event: 'duplicate', operationName: 'SyncTicks', hash12: '0123456789ab' }],
    [
      'UPSTREAM-ERROR graphql SyncTicks status=500',
      { event: 'upstream-error', operationName: 'SyncTicks', detail: 'status=500' },
    ],
    [
      'UPSTREAM-ERROR graphql SyncTicks code=INTERNAL_SERVER_ERROR',
      { event: 'upstream-error', operationName: 'SyncTicks', detail: 'code=INTERNAL_SERVER_ERROR' },
    ],
    ['REDACTED graphql Me', { event: 'redacted', operationName: 'Me' }],
    [
      'PSEUDONYMISED graphql GetSessionGroupedFeed 0123456789ab persons=21',
      { event: 'pseudonymised', operationName: 'GetSessionGroupedFeed', hash12: '0123456789ab', persons: 21 },
    ],
    [
      'NOTE graphql SyncTicks seen with 21 distinct variable sets',
      { event: 'note', operationName: 'SyncTicks', note: variantCountNote(21) },
    ],
    ['WS connection_init ack', { event: 'ws-ack' }],
    ['WS subscribe ClimbStatsUpdated', { event: 'ws-subscribe', operationName: 'ClimbStatsUpdated' }],
    ['WS error RSV1 must be clear', { event: 'ws-error', message: 'RSV1 must be clear' }],
  ];

  it.each(grammarLines)('round-trips %s', (body, parsed) => {
    const line = `${SCREENSHOT_BACKEND_LOG_PREFIX} ${body}`;
    expect(formatScreenshotBackendLine(parsed)).toBe(line);
    expect(parseScreenshotBackendLogLine(line)).toEqual(parsed);
  });

  it('parses a line that arrives behind a Metro/logcat prefix', () => {
    const parsed = parseScreenshotBackendLogLine(
      `09-08 09:00:00.123 I ReactNative: ${SCREENSHOT_BACKEND_LOG_PREFIX} HIT graphql SyncTicks 0123456789ab`,
    );
    expect(parsed).toEqual({
      event: 'hit',
      kind: 'graphql',
      operationName: 'SyncTicks',
      hash12: '0123456789ab',
      composed: null,
      uncoveredCount: 0,
      uncoveredIds: [],
    });
  });

  it('still parses a MISS line from a build that predates the variables field', () => {
    // An unparsed MISS is an INVISIBLE miss: findScreenshotBackendProblems would
    // skip it and pass a capture that shot an error placard.
    expect(
      parseScreenshotBackendLogLine(
        `${SCREENSHOT_BACKEND_LOG_PREFIX} MISS graphql SyncTicks 0123456789ab reason=no-fixture`,
      ),
    ).toEqual({
      event: 'miss',
      kind: 'graphql',
      operationName: 'SyncTicks',
      hash12: '0123456789ab',
      reason: 'no-fixture',
      variables: '',
    });
  });

  it('elides a batch of variables too long to belong in a log line', () => {
    const climbUuids = Array.from({ length: 60 }, (_, index) => `climb-${index}`);
    const formatted = formatMissVariables('ClimbStatsForClimbs', { boardName: 'kilter', climbUuids });
    expect(formatted).toHaveLength(MISS_VARIABLES_LOG_LIMIT + 1);
    expect(formatted.endsWith('…')).toBe(true);
    expect(formatted.startsWith('{"boardName":"kilter"')).toBe(true);
  });

  it('keeps the variables verbatim when they fit, ignored paths stripped', () => {
    expect(formatMissVariables('SyncTicks', { cursor: null })).toBe('{"cursor":null}');
    // The push token is hashed out of the key, so it must not reach the line either.
    expect(formatMissVariables('RegisterToken', { token: 'apns-token', platform: 'ios' })).toBe('{"platform":"ios"}');
  });

  it('ignores lines that are not ours, and an unknown reason', () => {
    expect(parseScreenshotBackendLogLine('[dev] QA notes: .boardsesh/qa-notes.md')).toBeNull();
    expect(
      parseScreenshotBackendLogLine(`${SCREENSHOT_BACKEND_LOG_PREFIX} MISS graphql SyncTicks abc reason=who-knows`),
    ).toBeNull();
  });

  it('round-trips the oversized-fixture note too', () => {
    const parsed: ScreenshotBackendLogLine = {
      event: 'note',
      operationName: 'SyncClimbs',
      note: fixtureSizeNote(FIXTURE_SIZE_NOTE_BYTES + 1),
    };
    expect(parseScreenshotBackendLogLine(formatScreenshotBackendLine(parsed))).toEqual(parsed);
  });
});

describe('findScreenshotBackendProblems', () => {
  const line = (body: string): string => `${SCREENSHOT_BACKEND_LOG_PREFIX} ${body}`;

  it('is silent on a clean replay log', () => {
    const log = [
      line('READY mode=replay port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=12 static=3'),
      line('HIT graphql SyncTicks 0123456789ab'),
      line('HIT static /static/avatars/a.jpg?size=64'),
      line('WS connection_init ack'),
      line('WS subscribe ClimbStatsUpdated'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
  });

  it('does not credit an auth-only hit toward the no-HIT-graphql check, and does not treat a WS error as a problem', () => {
    const log = [
      line('HIT auth credentials'),
      line('WS error RSV1 must be clear'),
      line('WS error RSV1 must be clear'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([
      'no HIT graphql lines in the screenshot backend log — the app never reached the replay backend; check that EXPO_PUBLIC_BACKEND_URL reached the Metro bundle.',
    ]);
  });

  it('never counts a PSEUDONYMISED line as a problem — it is the recorder doing its job', () => {
    const log = [
      line('READY mode=record port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=0 static=0'),
      line(
        'RECORDED graphql GetSessionGroupedFeed 0123456789ab -> graphql/GetSessionGroupedFeed/0123456789abcdef.json',
      ),
      line('PSEUDONYMISED graphql GetSessionGroupedFeed 0123456789ab persons=21'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'record' })).toEqual([]);
    expect(findScreenshotBackendNotes(log)).toEqual([]);
  });

  it('clears the no-HIT-graphql check once a single graphql hit lands, auth hit or not', () => {
    const log = [line('HIT auth credentials'), line('HIT graphql Me 0000aaaa1111')].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
  });

  it('collapses repeated misses into one line with a count and the re-record command', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('MISS graphql SyncTicks 0123456789ab reason=no-fixture'),
      line('MISS graphql SyncTicks 0123456789ab reason=no-fixture'),
      line('MISS graphql SyncTicks 0123456789ab reason=no-fixture'),
    ].join('\n');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('no recorded response for SyncTicks (variables 0123456789ab)');
    expect(problems[0]).toContain('×3');
    expect(problems[0]).toContain(RE_RECORD_COMMAND);
    expect(problems[0].endsWith('`.')).toBe(true);
  });

  it('prints the variables of the first occurrence, so a miss is diagnosable from the artifact alone', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line(
        'MISS graphql GetSessionGroupedFeed 0123456789ab reason=no-fixture variables={"input":{"cursor":"eyJvIjo4MH0"}}',
      ),
      line(
        'MISS graphql GetSessionGroupedFeed 0123456789ab reason=no-fixture variables={"input":{"cursor":"eyJvIjo4MH0"}}',
      ),
    ].join('\n');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('variables 0123456789ab = {"input":{"cursor":"eyJvIjo4MH0"}}');
    expect(problems[0]).toContain('×2');
  });

  it('fails a batched operation that never got one recorded id across the whole capture', () => {
    // Not timing: every batch of the operation came back empty, so the app is
    // asking about climbs the set does not know. For ticks nothing else fills
    // the row in, and the list would shoot with no send marks.
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('HIT graphql GetTicks 0123456789ab composed=0 uncovered=2 ids=climb-y,climb-z'),
      line('HIT graphql GetTicks 0123456789ac composed=0 uncovered=1 ids=climb-x'),
    ].join('\n');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('GetTicks was asked for 2 batch(es) and the recorded set covers none');
    expect(problems[0]).toContain('climb-y, climb-z');
    expect(problems[0]).toContain(RE_RECORD_COMMAND);
  });

  it('counts an exact-key hit of a batched operation as coverage', () => {
    const log = [
      line('HIT graphql GetTicks 0000aaaa1111'),
      line('HIT graphql GetTicks 0123456789ab composed=0 uncovered=2 ids=climb-y,climb-z'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
  });

  it('does not count a composed=0 answer as proof the app reached the recorded set', () => {
    const log = line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=0 uncovered=2 ids=climb-y,climb-z');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems.some((problem) => problem.includes('no HIT graphql lines'))).toBe(true);
  });

  it('does not fail a capture for a batch where no id was covered, and counts it apart in the note', () => {
    // Whether a chunk holds a covered id is flush timing (Android run
    // 37258958437), so it cannot decide a miss. It is still the batch most
    // worth a look, so the note says how many there were.
    const log = [
      line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=2 uncovered=18 ids=climb-c'),
      line('HIT graphql ClimbStatsForClimbs 0123456789ac composed=0 uncovered=2 ids=climb-y,climb-z'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
    expect(findScreenshotBackendNotes(log)).toEqual([
      'ClimbStatsForClimbs answered 2 batch(es) with 20 uncovered id(s), 1 of them with no recorded id at all — ' +
        'rows the recording never asked about; re-record if a visible row shows blank or wrong data.',
    ]);
  });

  it('mentions an operation answered from its replay default, without failing the capture', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('DEFAULT graphql ProfileAdminFlag 44136fa355b3'),
      line('DEFAULT graphql ProfileAdminFlag 44136fa355b3'),
    ].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
    expect(findScreenshotBackendNotes(log)).toEqual([
      'ProfileAdminFlag has no recorded fixture; answered 2 request(s) with its replay default.',
    ]);
  });

  it('does not count a replay default as proof the app reached the recorded set', () => {
    const log = line('DEFAULT graphql ProfileAdminFlag 44136fa355b3');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toHaveLength(1);
  });

  it('does not fail a capture for a partly-covered batch', () => {
    // Draw distance, a shuffled pool — routine, and it cannot blank a visible
    // row (the list's own counts render when there is no canonical row).
    const log = [line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=18 uncovered=2 ids=climb-y,climb-z')].join(
      '\n',
    );
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
  });

  it('counts a composed batch hit as a graphql hit', () => {
    const log = [line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=6')].join('\n');
    expect(findScreenshotBackendProblems(log, { mode: 'replay' })).toEqual([]);
  });

  it('names the drift when the document moved, not a missing fixture', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('MISS graphql SyncTicks 0123456789ab reason=document-changed'),
    ].join('\n');
    const [problem] = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problem).toContain('the query text for SyncTicks moved since it was recorded');
    expect(problem).toContain(RE_RECORD_COMMAND);
  });

  it('reports a replay run the app never reached', () => {
    const log = line('READY mode=replay port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=12 static=3');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems).toEqual([
      'no HIT graphql lines in the screenshot backend log — the app never reached the replay backend; check that EXPO_PUBLIC_BACKEND_URL reached the Metro bundle.',
    ]);
  });

  it('reports a static miss and an auth mismatch on replay', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('MISS static /static/beta-link-thumbnails/instagram/x.jpg?size=256'),
      line('MISS auth email=other@example.com expected=shots@boardsesh.com'),
    ].join('\n');
    const problems = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('/static/beta-link-thumbnails/instagram/x.jpg?size=256');
    expect(problems[1]).toContain(
      'the app signed in as other@example.com but the fixtures were recorded for shots@boardsesh.com',
    );
  });

  it('names a fixture that went unreadable mid-run, and how to fix it', () => {
    const log = [
      line('HIT graphql Me 0000aaaa1111'),
      line('MISS graphql SyncTicks 0123456789ab reason=unreadable-fixture'),
    ].join('\n');
    const [problem] = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problem).toContain('the recorded response for SyncTicks could not be read');
    expect(problem).toContain('the fixture file is missing or malformed');
    expect(problem).toContain(RE_RECORD_COMMAND);
  });

  it('names the fix for a route nobody serves', () => {
    const log = [line('HIT graphql Me 0000aaaa1111'), line('MISS route GET /api/v1/climbs')].join('\n');
    const [problem] = findScreenshotBackendProblems(log, { mode: 'replay' });
    expect(problem).toContain('the app called GET /api/v1/climbs');
    expect(problem).toContain('add a handler to scripts/lib/screenshot-backend.ts');
  });

  it('treats recording misses as normal but upstream errors and unknown routes as problems', () => {
    const log = [
      line('READY mode=record port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=0 static=0'),
      line('RECORDED graphql SyncTicks 0123456789ab -> graphql/SyncTicks/0123456789ab.json'),
      line('DUP graphql SyncTicks 0123456789ab'),
      line('NOTE graphql SyncTicks seen with 21 distinct variable sets'),
      line('UPSTREAM-ERROR graphql Feed status=500'),
      line('UPSTREAM-ERROR graphql Feed status=500'),
      line('MISS route GET /api/v1/climbs'),
    ].join('\n');
    const problems = findScreenshotBackendProblems(log, { mode: 'record' });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('upstream refused Feed (status=500)');
    expect(problems[0]).toContain('×2');
    expect(problems[1]).toContain('the app called GET /api/v1/climbs');
  });

  it('does not demand HIT lines from a recording run', () => {
    const log = line('READY mode=record port=8090 fixtures=/tmp/fx frozenNow=2026-09-08T09:00:00Z graphql=0 static=0');
    expect(findScreenshotBackendProblems(log, { mode: 'record' })).toEqual([]);
  });
});

describe('collectBatchItems', () => {
  const itemsById = new Map<string, unknown[]>([
    [
      'climb-a',
      [
        { climbUuid: 'climb-a', angle: 0 },
        { climbUuid: 'climb-a', angle: 20 },
      ],
    ],
    ['climb-b', [{ climbUuid: 'climb-b', angle: 40 }]],
    // Requested while recording, and the backend had nothing for it.
    ['climb-c', []],
  ]);

  it("returns every id's rows in request order", () => {
    const { items, unrecordedIds, answeredIds } = collectBatchItems(itemsById, ['climb-b', 'climb-a']);
    expect(items).toEqual([
      { climbUuid: 'climb-b', angle: 40 },
      { climbUuid: 'climb-a', angle: 0 },
      { climbUuid: 'climb-a', angle: 20 },
    ]);
    expect(unrecordedIds).toEqual([]);
    expect(answeredIds).toEqual(['climb-b', 'climb-a']);
  });

  it('answers a repeated id once, so a duplicate cannot duplicate rows', () => {
    // Nothing upstream promises the app's own chunk holds each id once, and no
    // real backend would answer the same climb twice.
    const { items, answeredIds } = collectBatchItems(itemsById, ['climb-a', 'climb-b', 'climb-a']);
    expect(items).toEqual([
      { climbUuid: 'climb-a', angle: 0 },
      { climbUuid: 'climb-a', angle: 20 },
      { climbUuid: 'climb-b', angle: 40 },
    ]);
    expect(answeredIds).toEqual(['climb-a', 'climb-b']);
  });

  it('reports an id nothing recorded once, however often it was asked for', () => {
    const { unrecordedIds } = collectBatchItems(itemsById, ['climb-z', 'climb-a', 'climb-z']);
    expect(unrecordedIds).toEqual(['climb-z']);
  });

  it('treats an id recorded with no rows as answered, not unrecorded', () => {
    const { items, unrecordedIds, answeredIds } = collectBatchItems(itemsById, ['climb-c']);
    expect(items).toEqual([]);
    expect(unrecordedIds).toEqual([]);
    expect(answeredIds).toEqual(['climb-c']);
  });
});

describe('findScreenshotBackendNotes', () => {
  const line = (body: string): string => `${SCREENSHOT_BACKEND_LOG_PREFIX} ${body}`;

  it('is silent when every batch was fully covered', () => {
    const log = [
      line('HIT graphql SyncTicks 0123456789ab'),
      line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=18'),
    ].join('\n');
    expect(findScreenshotBackendNotes(log)).toEqual([]);
  });

  it('counts the batches and the ids per operation', () => {
    const log = [
      line('HIT graphql ClimbStatsForClimbs 0123456789ab composed=18 uncovered=2 ids=climb-y,climb-z'),
      line('HIT graphql ClimbStatsForClimbs aaaabbbbcccc composed=9 uncovered=1 ids=climb-q'),
      line('HIT graphql GetBulkVoteSummaries ddddeeeeffff composed=20 uncovered=3 ids=one,two,three'),
      line('HIT graphql ClimbStatsForClimbs 111122223333 composed=4'),
    ].join('\n');
    const notes = findScreenshotBackendNotes(log);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toBe(
      'ClimbStatsForClimbs answered 2 batch(es) with 3 uncovered id(s) — rows the recording never asked about; ' +
        're-record if a visible row shows blank or wrong data.',
    );
    expect(notes[1]).toContain('GetBulkVoteSummaries answered 1 batch(es) with 3 uncovered id(s)');
  });
});

// The fixture set is committed to a PUBLIC repo and the capture walks public
// feeds, so a real climber's name reaching disk is the one failure here that
// cannot be undone by a re-record — it is already in git history. Every case
// below is either "this must be replaced" or "this must NOT be", and the second
// half matters as much: a rule that also renamed climbs or playlists would
// shoot the wrong screenshots and nobody would know which half was wrong.

const OWN_USER_ID = '11111111-1111-1111-1111-111111111111';
const OTHER_USER_ID = '22222222-2222-2222-2222-222222222222';

describe('pseudonymiseResponse', () => {
  it('preserves approved test-account identity only for exact matching IDs, including wall senders', () => {
    const approvedId = '33333333-3333-4333-8333-333333333333';
    const approvedProfile = { id: approvedId, displayName: 'Demo Climber', avatarUrl: 'https://cdn/approved.jpg' };
    const recorded = {
      approvedProfile,
      sameNameStranger: { userId: OTHER_USER_ID, displayName: 'Demo Climber', avatarUrl: 'https://cdn/stranger.jpg' },
      wall: {
        sentByUserId: approvedId,
        sentByDisplayName: 'Demo Climber',
        sentByAvatarUrl: 'https://cdn/approved.jpg',
      },
      otherWall: {
        sentByUserId: OTHER_USER_ID,
        sentByDisplayName: 'Demo Climber',
        sentByAvatarUrl: 'https://cdn/stranger.jpg',
      },
      nested: { id: approvedId, child: { userId: OTHER_USER_ID, displayName: 'Nested Stranger' } },
    };
    const options = { ownUserId: OWN_USER_ID, approvedTestUserIds: [approvedId] };
    const result = pseudonymiseResponse(recorded, options);
    expect(result.response).toEqual({
      approvedProfile,
      sameNameStranger: { userId: OTHER_USER_ID, displayName: pseudonymDisplayName(OTHER_USER_ID), avatarUrl: null },
      wall: recorded.wall,
      otherWall: {
        sentByUserId: OTHER_USER_ID,
        sentByDisplayName: pseudonymDisplayName(OTHER_USER_ID),
        sentByAvatarUrl: null,
      },
      nested: { id: approvedId, child: { userId: OTHER_USER_ID, displayName: pseudonymDisplayName(OTHER_USER_ID) } },
    });
    expect(findUnpseudonymisedPersonFields(result.response, options)).toEqual([]);
    expect(findUnpseudonymisedPersonFields(result.response, { ownUserId: OWN_USER_ID })).toHaveLength(4);
    expect(findUnpseudonymisedPersonFields(recorded, options)).toHaveLength(5);
    expect(pseudonymiseResponse(result.response, options).fields).toBe(0);
  });

  it('replaces another climber’s name, handle, avatar and email, keyed on their id', () => {
    const { response, persons, fields } = pseudonymiseResponse(
      {
        data: {
          participants: [
            {
              userId: OTHER_USER_ID,
              displayName: 'Xin Wei Chow',
              username: 'xwchow',
              avatarUrl: 'https://ws.boardsesh.com/static/avatars/22222222.jpg',
              email: 'xin@example.com',
              sends: 4,
            },
          ],
        },
      },
      { ownUserId: OWN_USER_ID },
    );
    const participant = (response as { data: { participants: Record<string, unknown>[] } }).data.participants[0];
    expect(participant.displayName).toBe(pseudonymDisplayName(OTHER_USER_ID));
    expect(participant.username).toBe(pseudonymHandle(OTHER_USER_ID));
    expect(participant.avatarUrl).toBeNull();
    expect(participant.email).toBe(`${pseudonymHandle(OTHER_USER_ID)}@${PSEUDONYM_EMAIL_DOMAIN}`);
    // Everything that is not a personal field is untouched.
    expect(participant.userId).toBe(OTHER_USER_ID);
    expect(participant.sends).toBe(4);
    expect(persons).toBe(1);
    expect(fields).toBe(4);
  });

  it('leaves our own account exactly as recorded', () => {
    const profile = {
      id: OWN_USER_ID,
      displayName: 'Test User',
      email: 'test@boardsesh.com',
      avatarUrl: 'https://ws.boardsesh.com/static/avatars/own.jpg',
    };
    const { response, persons, fields } = pseudonymiseResponse({ data: { profile } }, { ownUserId: OWN_USER_ID });
    expect((response as { data: { profile: unknown } }).data.profile).toEqual(profile);
    expect(persons).toBe(0);
    expect(fields).toBe(0);
  });

  it('gives one person the same pseudonym under every field name and in every fixture', () => {
    // Bonsai is BOTH a session participant and a playlist creator in the
    // committed set; a feed where the same climber reads as two different
    // people is exactly what a per-field hash would produce.
    const first = pseudonymiseResponse(
      { data: { participants: [{ userId: OTHER_USER_ID, displayName: 'Bonsai' }] } },
      { ownUserId: OWN_USER_ID },
    );
    const second = pseudonymiseResponse(
      { data: { playlists: [{ id: 'playlist-1', name: 'Warm up', creatorId: OTHER_USER_ID, creatorName: 'Bonsai' }] } },
      { ownUserId: OWN_USER_ID },
    );
    const participantName = (first.response as { data: { participants: { displayName: string }[] } }).data
      .participants[0].displayName;
    const playlist = (second.response as { data: { playlists: Record<string, unknown>[] } }).data.playlists[0];
    expect(participantName).toBe(playlist.creatorName);
    // …and the playlist's OWN name is not a person's name.
    expect(playlist.name).toBe('Warm up');
  });

  it('nulls a setter photo and keeps the setter name the Discover row joins it on', () => {
    // `setterAvatars` entries carry `userId`, so the photo is that person's and
    // goes; `setterUsername` is the public name on the climbs (see the note on
    // `PSEUDONYMISED_PERSON_FIELDS`) and must still match `setterStats`.
    const options = { ownUserId: OWN_USER_ID };
    const { response, persons, fields } = pseudonymiseResponse(
      {
        data: {
          setterAvatars: [
            { setterUsername: 'kilterjackie', userId: OTHER_USER_ID, avatarUrl: 'https://cdn/jackie.jpg' },
            { setterUsername: 'Test User', userId: OWN_USER_ID, avatarUrl: 'https://cdn/own.jpg' },
          ],
        },
      },
      options,
    );
    expect(response).toEqual({
      data: {
        setterAvatars: [
          { setterUsername: 'kilterjackie', userId: OTHER_USER_ID, avatarUrl: null },
          { setterUsername: 'Test User', userId: OWN_USER_ID, avatarUrl: 'https://cdn/own.jpg' },
        ],
      },
    });
    expect(persons).toBe(1);
    expect(fields).toBe(1);
    expect(findUnpseudonymisedPersonFields(response, options)).toEqual([]);
  });

  it('never touches a climb, playlist, board or grade name', () => {
    const catalogue = {
      data: {
        climb: { uuid: 'climb-1', name: 'Wax On', setter_username: 'kilterjackie', faUsername: 'ElliLevene' },
        playlist: { id: 'p1', uuid: 'p1', name: 'Projects 45' },
        board: { uuid: 'b1', name: "Marco's Board", ownerId: '00000000-0000-0000-0000-000000000000' },
        grade: { difficultyId: 21, name: '7A/V6' },
      },
    };
    const { response, persons, fields } = pseudonymiseResponse(catalogue, { ownUserId: OWN_USER_ID });
    expect(response).toEqual(catalogue);
    expect(persons).toBe(0);
    expect(fields).toBe(0);
  });

  it('leaves a board Boardsesh itself owns alone — the all-zero id is not a person', () => {
    const board = {
      uuid: 'b1',
      name: 'Gym wall',
      ownerId: '00000000-0000-0000-0000-000000000000',
      ownerDisplayName: 'Boardsesh',
      ownerAvatarUrl: null,
    };
    expect(pseudonymiseResponse({ data: { board } }, { ownUserId: OWN_USER_ID }).response).toEqual({ data: { board } });
  });

  it('rewrites a beta link’s Instagram handle, hashing the handle itself', () => {
    const { response, persons } = pseudonymiseResponse(
      {
        data: {
          recentBetaLinks: [
            {
              climbName: 'Trampoline',
              betaLink: {
                climbUuid: 'climb-1',
                link: 'https://www.instagram.com/p/DbuOJjnzruX/',
                foreignUsername: 'shoulderb0ard',
                thumbnail: '/static/beta-link-thumbnails/instagram/DbuOJjnzruX.jpg',
              },
            },
          ],
        },
      },
      { ownUserId: OWN_USER_ID },
    );
    const betaLink = (response as { data: { recentBetaLinks: { betaLink: Record<string, unknown> }[] } }).data
      .recentBetaLinks[0].betaLink;
    expect(betaLink.foreignUsername).toBe(pseudonymHandle('shoulderb0ard'));
    expect(betaLink.foreignUsername).toMatch(PSEUDONYM_HANDLE_PATTERN);
    expect(persons).toBe(1);
    // The post URL and its thumbnail key are public and the static fixture is
    // keyed on that shortcode — rewriting them would break the asset lookup.
    expect(betaLink.link).toBe('https://www.instagram.com/p/DbuOJjnzruX/');
    expect(betaLink.thumbnail).toBe('/static/beta-link-thumbnails/instagram/DbuOJjnzruX.jpg');
  });

  it('is idempotent — a second pass changes nothing and reports nothing', () => {
    const recorded = {
      data: {
        participants: [{ userId: OTHER_USER_ID, displayName: 'Travis Pagel', avatarUrl: 'https://x/y.jpg' }],
        betaLink: { climbUuid: 'c', foreignUsername: 'kilter.kroz' },
      },
    };
    const once = pseudonymiseResponse(recorded, { ownUserId: OWN_USER_ID });
    const twice = pseudonymiseResponse(once.response, { ownUserId: OWN_USER_ID });
    expect(twice.response).toEqual(once.response);
    expect(twice.persons).toBe(0);
    expect(twice.fields).toBe(0);
  });

  it('never mutates the response it was handed', () => {
    const recorded = { data: { participants: [{ userId: OTHER_USER_ID, displayName: 'Loren Wood' }] } };
    pseudonymiseResponse(recorded, { ownUserId: OWN_USER_ID });
    expect(recorded.data.participants[0].displayName).toBe('Loren Wood');
  });

  it('leaves a null personal field null rather than inventing a person', () => {
    const recorded = { data: { participants: [{ userId: OTHER_USER_ID, displayName: null, avatarUrl: null }] } };
    const { response, fields } = pseudonymiseResponse(recorded, { ownUserId: OWN_USER_ID });
    expect(response).toEqual(recorded);
    expect(fields).toBe(0);
  });

  it('attributes a shared field name to the person id, not the row id', () => {
    // `{ id, userId, displayName }` is a comment: the name is the commenter's,
    // so the pseudonym must hash from userId or the same climber would read
    // differently on every comment they left.
    const { response } = pseudonymiseResponse(
      { data: { comments: [{ id: 'comment-1', userId: OTHER_USER_ID, displayName: 'Lee Jet' }] } },
      { ownUserId: OWN_USER_ID },
    );
    const comment = (response as { data: { comments: { displayName: string }[] } }).data.comments[0];
    expect(comment.displayName).toBe(pseudonymDisplayName(OTHER_USER_ID));
    expect(comment.displayName).not.toBe(pseudonymDisplayName('comment-1'));
  });

  it('pseudonymises everyone, including us, when the account id is not known yet', () => {
    // A recording that somehow wrote a fixture before authenticating has no
    // `accountUserId`. Failing towards MORE pseudonymisation is the safe side.
    const { fields } = pseudonymiseResponse(
      { data: { profile: { id: OWN_USER_ID, displayName: 'Test User' } } },
      { ownUserId: null },
    );
    expect(fields).toBe(1);
  });
});

describe('the pseudonym word space', () => {
  it('generates a two-word name it can recognise again', () => {
    expect(isPseudonymDisplayName(pseudonymDisplayName(OTHER_USER_ID))).toBe(true);
    expect(isPseudonymDisplayName('Xin Wei Chow')).toBe(false);
    expect(isPseudonymDisplayName('Bonsai')).toBe(false);
    // Right shape, wrong words.
    expect(isPseudonymDisplayName('Purple Wombat')).toBe(false);
  });

  it('generates a handle matching the pattern the guard greps for', () => {
    expect(pseudonymHandle('shoulderb0ard')).toMatch(PSEUDONYM_HANDLE_PATTERN);
    expect(PSEUDONYM_HANDLE_PATTERN.test('kilter.kroz')).toBe(false);
  });

  it('holds no duplicate word, so the space really is as large as it looks', () => {
    expect(new Set(PSEUDONYM_ADJECTIVES).size).toBe(PSEUDONYM_ADJECTIVES.length);
    expect(new Set(PSEUDONYM_NOUNS).size).toBe(PSEUDONYM_NOUNS.length);
  });

  it('spreads ids across the whole space rather than piling onto one word', () => {
    const names = new Set<string>();
    for (let index = 0; index < 400; index += 1) {
      names.add(pseudonymDisplayName(`user-${index}`));
    }
    // A hash that ignored half its bits would collapse far below this.
    expect(names.size).toBeGreaterThan(300);
  });
});

describe('findUnpseudonymisedPersonFields', () => {
  it('names the path and value of a real name, handle or avatar left behind', () => {
    const offenders = findUnpseudonymisedPersonFields(
      {
        data: {
          participants: [
            { userId: OTHER_USER_ID, displayName: 'Scott Pedersen', avatarUrl: 'https://x/y.jpg' },
            { userId: OTHER_USER_ID, displayName: pseudonymDisplayName(OTHER_USER_ID), avatarUrl: null },
          ],
          betaLink: { climbUuid: 'c', foreignUsername: 'kilter.kroz' },
        },
      },
      { ownUserId: OWN_USER_ID },
    );
    expect(offenders).toEqual([
      'data.participants[0].displayName = "Scott Pedersen"',
      'data.participants[0].avatarUrl = "https://x/y.jpg"',
      'data.betaLink.foreignUsername = "kilter.kroz"',
    ]);
  });

  it('finds nothing in what pseudonymiseResponse just produced', () => {
    const recorded = {
      data: {
        participants: [{ userId: OTHER_USER_ID, displayName: 'Ivan Buryak', avatarUrl: 'https://x/y.jpg' }],
        betaLink: { climbUuid: 'c', foreignUsername: 'dong_board' },
        profile: { id: OWN_USER_ID, displayName: 'Test User', email: 'test@boardsesh.com' },
      },
    };
    const { response } = pseudonymiseResponse(recorded, { ownUserId: OWN_USER_ID });
    expect(findUnpseudonymisedPersonFields(response, { ownUserId: OWN_USER_ID })).toEqual([]);
  });
});

describe('legacy numeric-only presence recording compatibility', () => {
  const legacy = 'query BoardLiveSessions($boardId: Int!) { boardLiveSessions(boardId: $boardId) { sessionId } }';
  const current =
    'query BoardLiveSessions($boardId: Int!, $boardUuid: ID) { boardLiveSessions(boardId: $boardId, boardUuid: $boardUuid) { sessionId } }';
  const recorded: GraphqlFixtureFile = {
    formatVersion: 1,
    operationName: 'BoardLiveSessions',
    documentHash: 'original',
    variablesHash: 'original-vars',
    query: legacy,
    variables: { boardId: 42 },
    response: { data: { boardLiveSessions: [] } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  };
  it('keeps selections and recording bytes unchanged for exactly the optional argument addition', () => {
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({ response: recorded.response });
    expect(JSON.stringify(recorded)).toBe(bytes);
    expect(replayCompatibleFixtureResponse(current.replace('sessionId', 'sessionId name'), recorded)).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current.replace('$boardUuid: ID)', '$boardUuid: ID!)'), recorded),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current.replace('BoardLiveSessions', 'OtherRead'), {
        ...recorded,
        operationName: 'OtherRead',
      }),
    ).toBeNull();
  });
  it('keeps a supplied UUID in the variables hash so it cannot match a numeric-only recording', () => {
    const numeric = graphqlFixtureKey(
      { operationName: 'BoardLiveSessions', query: current, variables: { boardId: 42 } },
      sha256Hex,
    );
    const linked = graphqlFixtureKey(
      { operationName: 'BoardLiveSessions', query: current, variables: { boardId: 42, boardUuid: 'held-link' } },
      sha256Hex,
    );
    expect(numeric.variablesHash).not.toBe(linked.variablesHash);
  });
});

describe('Aurora history opt-in recording compatibility', () => {
  const legacy =
    'query BoardRecentHistory($boardId: Int!) { boardRecentHistory(boardId: $boardId) { climbUuid source } }';
  const current =
    'query BoardRecentHistory($boardId: Int!, $boardUuid: ID, $includeAurora: Boolean) { boardRecentHistory(boardId: $boardId, boardUuid: $boardUuid, includeAurora: $includeAurora) { climbUuid source } }';
  const fixture: GraphqlFixtureFile = {
    formatVersion: 1,
    operationName: 'BoardRecentHistory',
    documentHash: 'old-document',
    variablesHash: 'old-vars',
    query: legacy,
    variables: { boardId: 42 },
    response: { data: { boardRecentHistory: [] } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  };
  it('adapts only the two optional declarations and arguments, preserving recording bytes', () => {
    const bytes = JSON.stringify(fixture);
    expect(replayCompatibleFixtureResponse(current, fixture)).toEqual({ response: fixture.response });
    expect(JSON.stringify(fixture)).toBe(bytes);
    expect(
      replayCompatibleFixtureResponse(current.replace('climbUuid source', 'climbUuid source angle'), fixture),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(
        current.replace('$includeAurora: Boolean)', '$includeAurora: Boolean!)'),
        fixture,
      ),
    ).toBeNull();
  });
});

describe('SessionStatus replay geometry', () => {
  const legacy = 'query SessionStatus($sessionId: ID!) { sessionStatus(sessionId: $sessionId) }';
  const current = legacy.replace(') }', ') sessionRestoreBoardPath(sessionId: $sessionId) }');
  const fixture = (operationName: string, query: string, sessionId: string, data: unknown): GraphqlFixtureFile => ({
    formatVersion: 1,
    operationName,
    documentHash: 'original-hash',
    variablesHash: 'variables',
    query,
    variables: { sessionId },
    response: { data },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  });
  const status = fixture('SessionStatus', legacy, 'crew-1', { sessionStatus: 'active' });
  const preview = (boardPath: string, sessionId = 'crew-1') =>
    fixture('GetSession', 'query GetSession { session { id boardPath } }', sessionId, {
      session: { id: sessionId, boardPath },
    });

  it('recovers the current board from a matching GetSession recording', () => {
    const boardPath = 'kilter/8/25/26/40';
    expect(
      replayCompatibleFixtureResponse(current, status, { getSessionFixtures: () => [preview(boardPath)] }),
    ).toEqual({
      response: { data: { sessionStatus: 'active', sessionRestoreBoardPath: boardPath } },
    });
  });

  it('requires authoritative geometry from an unambiguous same-session recording', () => {
    expect(replayCompatibleFixtureResponse(current, status)).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current, status, {
        getSessionFixtures: () => [preview('kilter/8/25/26/40', 'other')],
      }),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current, status, {
        getSessionFixtures: () => [preview('kilter/8/25/26/40'), preview('quantum/9104/9204/1/35')],
      }),
    ).toBeNull();
    expect(
      replayCompatibleFixtureResponse(current, status, { getSessionFixtures: () => [preview('/b/warehouse')] }),
    ).toBeNull();
  });
});
