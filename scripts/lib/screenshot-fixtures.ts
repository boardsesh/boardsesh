/**
 * The screenshot fixture contract: how a recorded backend response is keyed, how
 * the manifest is shaped and validated, and the log grammar the replay/record
 * server speaks.
 *
 * PURE ON PURPOSE — no `node:` imports, no filesystem, no network. The server
 * (scripts/lib/screenshot-backend.ts) injects `sha256Hex` and does all the I/O,
 * and a mobile-side drift test can import this module under the React Native
 * vitest project without dragging Node builtins into that graph.
 */

/** Prefix every line the screenshot backend logs, so a tee'd capture log is greppable. */
export const SCREENSHOT_BACKEND_LOG_PREFIX = '[screenshot-backend]';

/** How much of a sha256 hex digest appears in a log line or a fixture filename. */
export const FIXTURE_HASH_DISPLAY_LENGTH = 12;

/** How much of a sha256 hex digest names a recorded static asset on disk. */
export const STATIC_KEY_LENGTH = 16;

/**
 * The exact command that rebuilds the fixture set from PROD. Quoted in every
 * remedy. `--fixtures record|replay` picks the fixture mode; `--backend
 * local|prod` picks the upstream the app talks to — a recording always targets
 * `prod`.
 */
export const RE_RECORD_COMMAND =
  'vp run mobile:screenshots -- --fixtures record --backend prod --platform ios --devices common --locales en-US --fresh';

export type ScreenshotBackendMode = 'replay' | 'record';

/**
 * Port the screenshot backend binds, and the port the orchestrator bakes into
 * the JS bundle's backend URLs. Defined here rather than in either caller so the
 * CLI default and the bundled URL cannot drift: a mismatch leaves the app
 * talking to nothing while the backend logs a clean, empty run.
 */
export const SCREENSHOT_BACKEND_DEFAULT_PORT = 8090;

/** Where a recorded fixture set lives, relative to the repo root. */
export const DEFAULT_SCREENSHOT_FIXTURES_DIR = 'packages/mobile/screenshot-fixtures';

/**
 * The backend port for this run: `BOARDSESH_SCREENSHOT_BACKEND_PORT` when it is
 * a usable port number, else the default. An unparseable or out-of-range
 * override falls back instead of throwing; the one caller that must reject a
 * bad value (the CLI's own `--port`) validates that flag itself.
 */
export function resolveScreenshotBackendPort(rawPort: string | undefined): number {
  const parsed = Number.parseInt(rawPort ?? '', 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return SCREENSHOT_BACKEND_DEFAULT_PORT;
  }
  return parsed;
}

/**
 * Now, to the second. Milliseconds are dropped so a recorded manifest reads
 * cleanly, and so the instant the orchestrator bakes into the JS bundle is the
 * exact string the manifest carries.
 */
export function startOfSecondIso(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}

/**
 * `startOfSecondIso`'s complement: the same epoch millisecond ceiled UP to the
 * start of its second, instead of truncated down. An instant already sitting
 * exactly on a whole second is returned unchanged.
 */
function ceilToSecondIso(epochMs: number): string {
  return startOfSecondIso(new Date(Math.ceil(epochMs / 1000) * 1000));
}

/**
 * The `frozenNow` a completed recording (or a merge of several) should use: a
 * capture is a long unattended run — one shard alone can take 20+ minutes — so
 * a `frozenNow` minted at the START and never revisited can end up EARLIER than
 * a response recorded near the end. Replaying that response would then render
 * its own wall-clock content (a tick's `firstTickAt`, a session's timestamp) as
 * being in the future relative to the frame the capture calls "now".
 *
 * The fix: `floorInstant` (the minted start instant, or an already-merged
 * `frozenNow`) is kept as-is UNLESS some response in `recordedAtInstants` was
 * recorded strictly after it — in which case the result moves to at least one
 * full second past the LATEST such response, ceiled to a whole second. A
 * response recorded before or at the floor needs no adjustment at all, so a
 * capture that didn't run long keeps the exact instant it minted.
 *
 * Applied at record time by `screenshot-backend.ts` (per fixture, against that
 * run's own start instant) and again at merge time by
 * `screenshot-fixtures-merge.ts` (per input, against that shard's own
 * `frozenNow`) — belt and braces, since a pre-fix or hand-edited input set
 * could still carry a `frozenNow` earlier than one of its own entries.
 */
export function finalizeRecordingFrozenNow(floorInstant: string, recordedAtInstants: readonly string[]): string {
  const floorMs = Date.parse(floorInstant);
  let latestResponseMs = -Infinity;
  for (const recordedAt of recordedAtInstants) {
    const parsedMs = Date.parse(recordedAt);
    if (parsedMs > latestResponseMs) {
      latestResponseMs = parsedMs;
    }
  }
  if (latestResponseMs <= floorMs) {
    return floorInstant;
  }
  // +1000ms before ceiling guarantees the result lands at least one full
  // second past latestResponseMs, however its own sub-second remainder falls —
  // ceiling alone (without the +1s) can land under a second away when
  // latestResponseMs already sits near the top of its second.
  return ceilToSecondIso(latestResponseMs + 1000);
}

// ---------------------------------------------------------------------------
// Keying
// ---------------------------------------------------------------------------

/**
 * The wire form of a GraphQL document, whitespace-insensitive.
 *
 * graphql-request's `gql` tag returns its template verbatim, so the bytes the
 * app POSTs are the bytes in the source file — including whatever indentation
 * the formatter last chose. Hashing the raw text would invalidate every fixture
 * the next time Prettier rewraps a query, so collapse runs of whitespace first.
 * That is deliberately NOT a GraphQL parse: pulling in `graphql` to normalise
 * punctuation would buy nothing this does not already cover, and would make the
 * recorder depend on the schema library the app happens to use.
 */
export function normalizeDocument(query: string): string {
  return query.replace(/\s+/g, ' ').trim();
}

/**
 * The selection a pinned DiscoverPlaylists recording predates: the nullable
 * grade band on each playlist (#6217). Replayed as null, so a capture shows
 * the cards without a band, exactly as they rendered when recorded.
 */
const DISCOVER_PLAYLISTS_GRADE_SELECTION = 'gradeSummary { gradedClimbCount p10Difficulty p90Difficulty }';

/**
 * The selection a pinned DiscoverPlaylists recording also predates: the
 * nullable layout each playlist is for (#8387). Discover only reads it to name
 * another board under a card's title on a widened scope, which no capture
 * opens, so it replays as null. Selected straight before
 * `isGeneratedRecommendation`.
 */
const DISCOVER_PLAYLISTS_PRIMARY_LAYOUT_SELECTION = 'primaryLayoutId isGeneratedRecommendation';

/**
 * The selection a pinned GetSmartPlaylist recording predates: a view's count
 * before its filters (#6651). Null on every request without a filtering view,
 * which is every request a capture makes, so it replays as null.
 */
const SMART_PLAYLIST_UNFILTERED_COUNT_SELECTION = 'unfilteredCount';

/**
 * The selection a pinned SessionUpdates recording predates: the crew rest
 * clock's `SessionRestCadenceChanged` member (#5382). A fragment on a union
 * member the recorded frame (a SessionRosterSnapshot) is not, so the recorded
 * response replays unchanged. Must match the fragment in
 * packages/mobile/src/lib/graphql/operations.ts byte for byte once whitespace
 * is collapsed.
 */
export const SESSION_REST_CADENCE_SELECTION =
  '... on SessionRestCadenceChanged { restCadence { mode targetSeconds autoAdvance autoAdvanceOnce advanceOn ' +
  'source isRunning anchorAt pausedElapsedSeconds lastFiredBeatAt lastTickQueueItemUuid lastTickStatus ' +
  'setByParticipantId } ' +
  'revision serverNow isSnapshot action }';

/**
 * The selection a pinned GetSessionWorkoutHeadlines recording predates: the
 * board a headline's target grade is on (#7027), selected straight after
 * `mainTargetGrade`. Nullable, so it replays as null: the card then reads the
 * grade on the shared scale, exactly as it rendered when recorded.
 */
const WORKOUT_HEADLINE_BOARD_SELECTION = 'mainTargetGrade mainTargetBoardType';

/**
 * The selection a pinned GetSession recording predates: whether the session is
 * a gym's always-on one (#6591), which decides whether the join screen says
 * everyone in it sees your name. Non-null, so it is never invented: see
 * `replayGetSessionWithPermanence`.
 */
const GET_SESSION_PERMANENCE_SELECTION = 'isPermanent';
const SESSION_RESTORE_BOARD_SELECTION = 'sessionRestoreBoardPath(sessionId: $sessionId)';

/** Recordings from the same fixture set that a compatibility adapter may cite. */
export type ReplayCompatibilityEvidence = {
  /**
   * Every JoinSession recording in the set. Read only when a GetSession
   * recording predates `isPermanent`, so callers can load it lazily.
   */
  joinSessionFixtures?: () => readonly GraphqlFixtureFile[];
  getSessionFixtures?: () => readonly GraphqlFixtureFile[];
};

/**
 * The operations whose pinned recordings predate a tick's nullable
 * `characteristics` (#5245). Every tick object in them selects it straight
 * after `isNoMatch`, sometimes twice in one document (a session's highlights
 * and its grouped items), so the single-copy `matchesWithoutSelection` rule does
 * not fit. Replayed as null on every tick, which is what the drawer showed for
 * these climbs when the set was recorded. GetCrewFeed was recorded with the current fragment in the additive overlay.
 */
const TICK_CHARACTERISTICS_OPERATIONS = new Set([
  'GetSessionDetail',
  'GetSessionGroupedFeed',
  'GetUserGroupedAscentsFeed',
]);
const TICK_CHARACTERISTICS_SELECTION = 'isNoMatch characteristics';

/**
 * The operations whose pinned recordings predate each board's
 * `litByWallDevice`, selected straight after `hasLeds` on every board object.
 * The field is non-null, so it replays as `false`, never null: that is the
 * value the column (`NOT NULL DEFAULT false`) gave every board row that existed
 * when these sets were recorded, so it is a fact about the recorded boards, not
 * an invented one. A recording that already holds the field is not this case.
 */
const BOARD_WALL_DEVICE_OPERATIONS = new Set(['GetBoard', 'GetMyBoards', 'GetGymBoardsForSwitcher']);
const BOARD_WALL_DEVICE_SELECTION = 'hasLeds litByWallDevice';

/**
 * The same three operations predate each board's `canDelete` and
 * `canRemoveFromGym` (#8043), which every board object now selects as a pair
 * (after `isPinnedByMe` in BOARD_FIELDS, after `canEdit` in GYM_BOARD_FIELDS).
 * Both are non-null and say what the viewer may do, which the recording cannot
 * tell us, so they replay as `false`: the conservative answer, under which a
 * screen offers no staff action the recording never showed. No capture opens a
 * board card's menu, so no shot changes. A recording that already holds either
 * field is not this case.
 */
const BOARD_STAFF_ACTION_SELECTION = ' canDelete canRemoveFromGym';

/**
 * The same three operations also predate each board's `openReportCount` and
 * `viewerHasOpenReport` (#8043, report a problem), selected as a pair straight
 * after `canRemoveFromGym` (in BOARD_FIELDS, and after GYM_BOARD_FIELDS in
 * GetGymBoardsForSwitcher). Both are nullable and the server
 * answers null for a viewer they don't concern, which is what the recording's
 * viewer would have read for boards nobody had reported (reports did not exist
 * when the sets were recorded). So they replay as null: no "Reported" pill, no
 * review row. A recording that already holds either field is not this case.
 */
const BOARD_REPORT_FLAG_SELECTION = ' openReportCount viewerHasOpenReport';

/** Exact optional capability-argument change; selections and fixture variable keys stay unchanged. */
const PRESENCE_CAPABILITY_OPERATIONS = new Set([
  'BoardNowPlaying',
  'BoardRecentHistory',
  'BoardHistoryPage',
  'BoardRecentClimbs',
  'BoardHistory',
  'BoardClimbRecentSenders',
  'BoardPresenceStats',
  'BoardConnection',
  'BoardQueuePreview',
  'BoardQueuePreviewUpdates',
  'BoardLiveSessions',
]);

export const AURORA_HISTORY_CAPABILITY_OPERATIONS = new Set([
  'BoardNowPlaying',
  'BoardRecentHistory',
  'BoardHistoryPage',
]);

/** The pinned wall must be the same one whose join the screenshot recorded. */
export function legacyScreenshotJoinVariables(variables: unknown): Record<string, unknown> | null {
  if (!isRecord(variables)) {
    return null;
  }
  const { expectedBoardPath, ...recordedVariables } = variables;
  const { boardPath } = recordedVariables;
  if (typeof expectedBoardPath !== 'string' || typeof boardPath !== 'string') {
    return null;
  }
  const positionalPath = /^\/?[a-z-]+\/\d+\/\d+\/[\d,]+\/-?\d+$/;
  if (
    !positionalPath.test(expectedBoardPath) ||
    boardPath.replace(/^\//, '') !== expectedBoardPath.replace(/^\//, '')
  ) {
    return null;
  }
  return recordedVariables;
}

/**
 * Pinned recordings that predate a field the current document now selects.
 * Adapt those responses in memory; never rewrite their bytes or hashes. A
 * nullable field may replay as null; a non-null one only as a value the same
 * set recorded. An exact selection match keeps every other document/schema
 * change detectable.
 *
 * - GetBoard / GetMyBoards: the spray-only `sprayImport`, null on every
 *   manufacturer board.
 * - DiscoverPlaylists: each playlist's `gradeSummary`, and its
 *   `primaryLayoutId` (`replayDiscoverPlaylistsWithoutPrimaryLayout`), which
 *   composes with the grade adapter.
 * - GetSmartPlaylist: the list's `unfilteredCount`.
 * - SessionUpdates: the crew rest clock's union member, which the recorded
 *   roster frame never is.
 * - GetSession: the non-null `isPermanent`, taken from what the set recorded
 *   (`replayGetSessionWithPermanence`), never defaulted.
 * - SessionStatus: the active board geometry, from a same-session GetSession
 *   recording with a positional board path.
 * - GetSessionDetail / GetSessionGroupedFeed / GetUserGroupedAscentsFeed: each
 *   tick's `characteristics`.
 * - GetBoard / GetMyBoards / GetGymBoardsForSwitcher: each board's non-null
 *   `litByWallDevice`, as `false` (`replayBoardsWithoutWallDevice`). It
 *   composes with the `sprayImport` adapter above.
 * - GetBoard / GetMyBoards / GetGymBoardsForSwitcher: each board's non-null
 *   `canDelete` and `canRemoveFromGym`, as `false`
 *   (`replayBoardsWithoutStaffActions`). It composes with both adapters above.
 * - GetBoard / GetMyBoards / GetGymBoardsForSwitcher: each board's nullable
 *   `openReportCount` and `viewerHasOpenReport`, as null
 *   (`replayBoardsWithoutReportFlags`). It composes with every board adapter
 *   above.
 * - GetSessionWorkoutHeadlines: each headline's `mainTargetBoardType`.
 */
export function replayCompatibleFixtureResponse(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence = {},
): { response: unknown } | null {
  const operationName = resolveOperationName({ query: requestQuery });
  if (operationName !== fixture.operationName) {
    return null;
  }
  const controllerRouteAdaptation = replayWithoutControllerRoute(requestQuery, fixture, evidence);
  if (controllerRouteAdaptation) {
    return controllerRouteAdaptation;
  }
  if (operationName === 'GetIntegrations') {
    return replayUnreleasedStravaAvailability(requestQuery, fixture);
  }
  if (operationName === 'GetSession') {
    return replayGetSessionWithPermanence(requestQuery, fixture, evidence);
  }
  if (operationName === 'SessionStatus') {
    return replaySessionStatusWithBoard(requestQuery, fixture, evidence);
  }
  if (operationName === 'JoinSession') {
    const guarded = normalizeDocument(requestQuery);
    const declaration = ', $expectedBoardPath: String';
    const argument = ', expectedBoardPath: $expectedBoardPath';
    if (guarded.split(declaration).length === 2 && guarded.split(argument).length === 2) {
      const legacy = guarded.replace(declaration, '').replace(argument, '');
      if (legacy === normalizeDocument(fixture.query)) {
        return { response: fixture.response };
      }
      return replayCompatibleFixtureResponse(legacy, fixture, evidence);
    }
  }
  if (BOARD_WALL_DEVICE_OPERATIONS.has(operationName ?? '')) {
    // The newest board fields first: each adapter strips its own selection and
    // hands the rest back here, so a recording that predates both still lands.
    const withoutReportFlags = replayBoardsWithoutReportFlags(requestQuery, fixture, evidence);
    if (withoutReportFlags) {
      return withoutReportFlags;
    }
    const withoutStaffActions = replayBoardsWithoutStaffActions(requestQuery, fixture, evidence);
    if (withoutStaffActions) {
      return withoutStaffActions;
    }
    const adapted = replayBoardsWithoutWallDevice(requestQuery, fixture, evidence);
    if (adapted) {
      return adapted;
    }
  }
  if (PRESENCE_CAPABILITY_OPERATIONS.has(operationName ?? '')) {
    let normalized = normalizeDocument(requestQuery);
    const recorded = normalizeDocument(fixture.query);
    const capabilities = [{ declaration: ', $boardUuid: ID', argument: ', boardUuid: $boardUuid' }];
    if (AURORA_HISTORY_CAPABILITY_OPERATIONS.has(operationName ?? '')) {
      capabilities.push({ declaration: ', $includeAurora: Boolean', argument: ', includeAurora: $includeAurora' });
    }
    for (const { declaration, argument } of capabilities) {
      if (!recorded.includes(declaration) && normalized.includes(declaration)) {
        if (normalized.split(declaration).length !== 2 || normalized.split(argument).length !== 2) {
          return null;
        }
        normalized = normalized.replace(declaration, '').replace(argument, '');
      }
    }
    if (normalized !== recorded) {
      return null;
    }
    // The replay backend selects an entry by the unchanged variables hash first.
    // Supplying a UUID therefore needs its own recording, never this old no-link response.
    return { response: fixture.response };
  }
  if (operationName === 'DiscoverPlaylists') {
    return (
      replayDiscoverPlaylistsWithoutPrimaryLayout(requestQuery, fixture) ??
      replayDiscoverPlaylistsWithoutGrades(requestQuery, fixture)
    );
  }
  if (operationName === 'GetSmartPlaylist') {
    return replaySmartPlaylistWithoutUnfilteredCount(requestQuery, fixture);
  }
  if (operationName === 'SessionUpdates') {
    return replaySessionUpdatesWithoutRestCadence(requestQuery, fixture);
  }
  if (operationName === 'GetSessionWorkoutHeadlines') {
    return replayWorkoutHeadlinesWithoutBoard(requestQuery, fixture);
  }
  if (TICK_CHARACTERISTICS_OPERATIONS.has(operationName ?? '')) {
    return replayTicksWithoutCharacteristics(requestQuery, fixture);
  }
  if (!['GetBoard', 'GetMyBoards'].includes(operationName ?? '')) {
    return null;
  }
  const selection = 'sprayImport { wallUuid versionId detectionId stage queuePosition retryAt resetOfWallUuid }';
  if (!matchesWithoutSelection(requestQuery, selection, fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  const manufacturerBoards = new Set(['kilter', 'tension', 'moonboard', 'grasshopper', 'woods', 'decoy']);
  const compatibleBoard = (board: unknown): board is Record<string, unknown> =>
    isRecord(board) &&
    typeof board.boardType === 'string' &&
    manufacturerBoards.has(board.boardType) &&
    (board.sprayImport === undefined || board.sprayImport === null);
  if (operationName === 'GetBoard') {
    if (data.board === null) {
      return { response };
    }
    if (!compatibleBoard(data.board)) {
      return null;
    }
    return { response: { ...response, data: { ...data, board: { ...data.board, sprayImport: null } } } };
  }
  if (!isRecord(data.myBoards) || !Array.isArray(data.myBoards.boards)) {
    return null;
  }
  if (!data.myBoards.boards.every(compatibleBoard)) {
    return null;
  }
  return {
    response: {
      ...response,
      data: {
        ...data,
        myBoards: { ...data.myBoards, boards: data.myBoards.boards.map((board) => ({ ...board, sprayImport: null })) },
      },
    },
  };
}

/** Historical non-Quantum climbs have no controller route identity. Keep recordings immutable. */
function replayWithoutControllerRoute(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  const compatibleOperations = new Set([
    'GetClimb',
    'SearchClimbs',
    'GetSmartPlaylist',
    'GetSessionQueueState',
    'JoinSession',
    'QueueUpdates',
  ]);
  if (!compatibleOperations.has(fixture.operationName ?? '')) {
    return null;
  }
  const normalized = normalizeDocument(requestQuery);
  const withoutControllerRoute = normalizeDocument(normalized.replace(/\bcontrollerRouteUuid\b/g, ''));
  if (normalized === withoutControllerRoute) {
    return null;
  }
  const adapted =
    withoutControllerRoute === normalizeDocument(fixture.query)
      ? { response: fixture.response }
      : replayCompatibleFixtureResponse(withoutControllerRoute, fixture, evidence);
  if (!adapted) {
    return null;
  }

  let unsupported = false;
  const addControllerIdentity = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(addControllerIdentity);
    }
    if (!isRecord(node)) {
      return node;
    }
    // A Quantum recording needs genuine controller identities; never invent one.
    if (node.boardType === 'quantum' || node.boardName === 'quantum') {
      unsupported = true;
    }
    const result = Object.fromEntries(Object.entries(node).map(([key, entry]) => [key, addControllerIdentity(entry)]));
    if (typeof node.uuid === 'string' && Object.hasOwn(node, 'frames')) {
      if (node.controllerRouteUuid !== undefined) {
        unsupported = true;
      }
      result.controllerRouteUuid = null;
    }
    return result;
  };
  addControllerIdentity(fixture.variables);
  const response = addControllerIdentity(adapted.response);
  return unsupported ? null : { response };
}

/** The request is the recorded document plus exactly one copy of `selection`, and nothing else. */
function matchesWithoutSelection(requestQuery: string, selection: string, fixture: GraphqlFixtureFile): boolean {
  const normalized = normalizeDocument(requestQuery);
  if (normalized.split(selection).length !== 2) {
    return false;
  }
  return normalizeDocument(normalized.replace(selection, '')) === normalizeDocument(fixture.query);
}

/**
 * GetSession recorded before the join screen selected `isPermanent` (#6591).
 * The field is non-null and decides what the screen tells the climber, so this
 * only replays a value the same set recorded:
 *
 * - the recorded session already carries a boolean `isPermanent`, which
 *   replays unchanged. The shared and Apple campaign sets' GetSession is a
 *   hand-curated recording (`upstream: local:curated-shared-session`) that
 *   holds `false`;
 * - or it carries none, and the set's JoinSession replies recorded one for the
 *   same session id (`recordedJoinSessionPermanence`). The CPP sets are this
 *   case: their sessions are permanent by design.
 *
 * Anything else stays a miss: a null session, a non-boolean value, no or
 * disagreeing JoinSession evidence, or any other change to the document.
 */
function replayGetSessionWithPermanence(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  // A whole token, exactly once: `matchesWithoutSelection` alone would also
  // accept the name spliced into another field's.
  if (normalizeDocument(requestQuery).split(` ${GET_SESSION_PERMANENCE_SELECTION} `).length !== 2) {
    return null;
  }
  if (!matchesWithoutSelection(requestQuery, GET_SESSION_PERMANENCE_SELECTION, fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  const session = data.session;
  if (!isRecord(session)) {
    return null;
  }
  if (typeof session.isPermanent === 'boolean') {
    return { response };
  }
  if (session.isPermanent !== undefined) {
    return null;
  }
  const sessionId = isRecord(fixture.variables) ? fixture.variables.sessionId : undefined;
  if (typeof sessionId !== 'string' || session.id !== sessionId) {
    return null;
  }
  const isPermanent = recordedJoinSessionPermanence(sessionId, evidence.joinSessionFixtures?.() ?? []);
  if (isPermanent === null) {
    return null;
  }
  return { response: { ...response, data: { ...data, session: { ...session, isPermanent } } } };
}

/**
 * The `isPermanent` the JoinSession replies among `joinSessionFixtures`
 * recorded for `sessionId`, or null when none recorded one or they disagree.
 * Replies that selected no `isPermanent` (the native Live Activity join) say
 * nothing either way and are skipped.
 */
export function recordedJoinSessionPermanence(
  sessionId: string,
  joinSessionFixtures: readonly GraphqlFixtureFile[],
): boolean | null {
  const recorded = new Set<boolean>();
  for (const fixture of joinSessionFixtures) {
    if (fixture.operationName !== 'JoinSession') {
      continue;
    }
    if (!isRecord(fixture.variables) || fixture.variables.sessionId !== sessionId) {
      continue;
    }
    if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
      continue;
    }
    const joined = fixture.response.data.joinSession;
    if (!isRecord(joined) || joined.id !== sessionId || typeof joined.isPermanent !== 'boolean') {
      continue;
    }
    recorded.add(joined.isPermanent);
  }
  return recorded.size === 1 ? [...recorded][0] : null;
}

/** Use only the durable board path witnessed by GetSession in this replay set. */
function replaySessionStatusWithBoard(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  if (!matchesWithoutSelection(requestQuery, SESSION_RESTORE_BOARD_SELECTION, fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data) || !isRecord(fixture.variables)) {
    return null;
  }
  const { sessionStatus } = fixture.response.data;
  if (sessionStatus === null || sessionStatus === 'ended') {
    return { response: { ...fixture.response, data: { ...fixture.response.data, sessionRestoreBoardPath: null } } };
  }
  const { sessionId } = fixture.variables;
  if (sessionStatus !== 'active' || typeof sessionId !== 'string') {
    return null;
  }

  const paths = new Set<string>();
  for (const preview of evidence.getSessionFixtures?.() ?? []) {
    if (
      preview.operationName !== 'GetSession' ||
      !isRecord(preview.variables) ||
      preview.variables.sessionId !== sessionId
    ) {
      continue;
    }
    if (!isRecord(preview.response) || !isRecord(preview.response.data)) {
      continue;
    }
    const session = preview.response.data.session;
    if (!isRecord(session) || session.id !== sessionId || typeof session.boardPath !== 'string') {
      continue;
    }
    paths.add(session.boardPath);
  }
  const [boardPath] = paths;
  if (paths.size !== 1 || !/^\/?[a-z]+\/\d+\/\d+\//.test(boardPath)) {
    return null;
  }
  return { response: { ...fixture.response, data: { ...fixture.response.data, sessionRestoreBoardPath: boardPath } } };
}

/**
 * Test-only rollout default for the pinned, disconnected Strava capture. That
 * unreleased integration was unavailable to the screenshot athlete. Keep the
 * immutable recording bytes/hash untouched; never adapt an enrolled account,
 * another provider, or any document change beyond these two new selections.
 */
function replayUnreleasedStravaAvailability(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  if (!matchesWithoutSelection(requestQuery, 'available unavailableReason', fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  if (!Array.isArray(data.integrations) || data.integrations.length !== 1) {
    return null;
  }
  const strava = data.integrations[0];
  if (
    !isRecord(strava) ||
    strava.provider !== 'STRAVA' ||
    strava.connected !== false ||
    strava.status !== null ||
    strava.externalAccountName !== null ||
    strava.available !== undefined
  ) {
    return null;
  }
  return {
    response: {
      ...response,
      data: { ...data, integrations: [{ ...strava, available: false, unavailableReason: 'not_enabled' }] },
    },
  };
}

function replaySessionUpdatesWithoutRestCadence(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  if (!matchesWithoutSelection(requestQuery, SESSION_REST_CADENCE_SELECTION, fixture)) {
    return null;
  }
  // Only a frame of another member replays untouched: a recording that already
  // holds a rest clock frame was made with the fragment, so it is not this case.
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const event = fixture.response.data.sessionUpdates;
  if (!isRecord(event) || event.__typename === 'SessionRestCadenceChanged') {
    return null;
  }
  return { response: fixture.response };
}

function replayDiscoverPlaylistsWithoutGrades(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  if (!matchesWithoutSelection(requestQuery, DISCOVER_PLAYLISTS_GRADE_SELECTION, fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  const result = data.discoverPlaylists;
  if (!isRecord(result) || !Array.isArray(result.playlists)) {
    return null;
  }
  // A recording that already carries a band is not one this shim was written for.
  if (!result.playlists.every((playlist) => isRecord(playlist) && playlist.gradeSummary === undefined)) {
    return null;
  }
  return {
    response: {
      ...response,
      data: {
        ...data,
        discoverPlaylists: {
          ...result,
          playlists: result.playlists.map((playlist: Record<string, unknown>) => ({ ...playlist, gradeSummary: null })),
        },
      },
    },
  };
}

/**
 * A recording from before `primaryLayoutId` (#8387), with or without its grade
 * band: strip the field, replay what is left (through the grade adapter when
 * the recording predates that too), then answer null on every playlist.
 */
function replayDiscoverPlaylistsWithoutPrimaryLayout(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  if (normalized.split(DISCOVER_PLAYLISTS_PRIMARY_LAYOUT_SELECTION).length !== 2) {
    return null;
  }
  const legacy = normalizeDocument(
    normalized.replace(DISCOVER_PLAYLISTS_PRIMARY_LAYOUT_SELECTION, 'isGeneratedRecommendation'),
  );
  const adapted =
    legacy === normalizeDocument(fixture.query)
      ? { response: fixture.response }
      : replayDiscoverPlaylistsWithoutGrades(legacy, fixture);
  if (!adapted || !isRecord(adapted.response) || !isRecord(adapted.response.data)) {
    return null;
  }
  const response = adapted.response;
  const data = adapted.response.data;
  const result = data.discoverPlaylists;
  if (!isRecord(result) || !Array.isArray(result.playlists)) {
    return null;
  }
  // A recording that already carries the layout is not one this shim was written for.
  if (!result.playlists.every((playlist) => isRecord(playlist) && playlist.primaryLayoutId === undefined)) {
    return null;
  }
  return {
    response: {
      ...response,
      data: {
        ...data,
        discoverPlaylists: {
          ...result,
          playlists: result.playlists.map((playlist: Record<string, unknown>) => ({
            ...playlist,
            primaryLayoutId: null,
          })),
        },
      },
    },
  };
}

function replaySmartPlaylistWithoutUnfilteredCount(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  if (!matchesWithoutSelection(requestQuery, SMART_PLAYLIST_UNFILTERED_COUNT_SELECTION, fixture)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  const result = data.smartPlaylist;
  // A recording that already carries the count is not one this shim was written for.
  if (!isRecord(result) || result.unfilteredCount !== undefined) {
    return null;
  }
  return {
    response: { ...response, data: { ...data, smartPlaylist: { ...result, unfilteredCount: null } } },
  };
}

function replayWorkoutHeadlinesWithoutBoard(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  const pieces = normalized.split(WORKOUT_HEADLINE_BOARD_SELECTION);
  // Exactly one copy, straight after `mainTargetGrade`, and no other change.
  if (pieces.length !== 2 || normalized.split('mainTargetBoardType').length !== 2) {
    return null;
  }
  if (pieces.join('mainTargetGrade') !== normalizeDocument(fixture.query)) {
    return null;
  }
  if (!isRecord(fixture.response) || !isRecord(fixture.response.data)) {
    return null;
  }
  const response = fixture.response;
  const data = fixture.response.data;
  const headlines = data.sessionWorkoutHeadlines;
  if (!Array.isArray(headlines)) {
    return null;
  }
  // A recording that already carries the board was made with it, so it is not this case.
  if (!headlines.every((headline) => isRecord(headline) && headline.mainTargetBoardType === undefined)) {
    return null;
  }
  return {
    response: {
      ...response,
      data: {
        ...data,
        sessionWorkoutHeadlines: headlines.map((headline: Record<string, unknown>) => ({
          ...headline,
          mainTargetBoardType: null,
        })),
      },
    },
  };
}

function replayTicksWithoutCharacteristics(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  const pieces = normalized.split(TICK_CHARACTERISTICS_SELECTION);
  // Every tick selects the field, so a bare `isNoMatch` left over means some
  // other change, and the response walk below would answer a field nobody asked for.
  if (pieces.length < 2 || normalized.split('isNoMatch').length !== pieces.length) {
    return null;
  }
  if (pieces.join('isNoMatch') !== normalizeDocument(fixture.query)) {
    return null;
  }
  if (!isRecord(fixture.response) || fixture.response.data === undefined) {
    return null;
  }
  // A recording that already carries the field was made with it, so it is not this case.
  if (containsKey(fixture.response.data, 'characteristics')) {
    return null;
  }
  return { response: { ...fixture.response, data: withNullCharacteristics(fixture.response.data) } };
}

/**
 * A board document recorded before `litByWallDevice`: the request is the
 * recorded one with the field straight after every `hasLeds`, plus any change
 * another adapter accepts (GetBoard's `sprayImport`). Every board in the
 * response gets `litByWallDevice: false` beside its `hasLeds`.
 */
function replayBoardsWithoutWallDevice(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  const pieces = normalized.split(BOARD_WALL_DEVICE_SELECTION);
  // Every board selects it after `hasLeds`, so a stray copy anywhere else means
  // some other change.
  if (pieces.length < 2 || normalized.split('litByWallDevice').length !== pieces.length) {
    return null;
  }
  if (!isRecord(fixture.response) || fixture.response.data === undefined) {
    return null;
  }
  if (containsKey(fixture.response.data, 'litByWallDevice')) {
    return null;
  }
  const withoutWallDevice = pieces.join('hasLeds');
  // The request minus the field has no `litByWallDevice` left, so this cannot
  // come back here: it is the recorded document, or another adapter's change.
  const base =
    withoutWallDevice === normalizeDocument(fixture.query)
      ? { response: fixture.response }
      : replayCompatibleFixtureResponse(withoutWallDevice, fixture, evidence);
  if (!base || !isRecord(base.response)) {
    return null;
  }
  return { response: { ...base.response, data: withWallDeviceOff(base.response.data) } };
}

/**
 * A board document recorded before `canDelete` and `canRemoveFromGym`: the
 * request is the recorded one with the pair added to every board object, plus
 * any change another adapter accepts. Every board in the response (each object
 * that answers `canEdit`, which every board selection carries) gets both as
 * `false`.
 */
function replayBoardsWithoutStaffActions(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  const pieces = normalized.split(BOARD_STAFF_ACTION_SELECTION);
  // Always the pair, in that order: a lone copy of either means some other change.
  if (pieces.length < 2) {
    return null;
  }
  if (normalized.split('canDelete').length !== pieces.length) {
    return null;
  }
  if (normalized.split('canRemoveFromGym').length !== pieces.length) {
    return null;
  }
  if (!isRecord(fixture.response) || fixture.response.data === undefined) {
    return null;
  }
  if (containsKey(fixture.response.data, 'canDelete') || containsKey(fixture.response.data, 'canRemoveFromGym')) {
    return null;
  }
  const withoutStaffActions = pieces.join('');
  // The request minus the pair has neither field left, so this cannot come back
  // here: it is the recorded document, or another adapter's change.
  const base =
    withoutStaffActions === normalizeDocument(fixture.query)
      ? { response: fixture.response }
      : replayCompatibleFixtureResponse(withoutStaffActions, fixture, evidence);
  if (!base || !isRecord(base.response)) {
    return null;
  }
  return { response: { ...base.response, data: withStaffActionsOff(base.response.data) } };
}

/**
 * A board document recorded before `openReportCount` and `viewerHasOpenReport`:
 * the request is the recorded one with the pair added to every board object,
 * plus any change another adapter accepts. Every board in the response (each
 * object that answers `canEdit`) gets both as null.
 */
function replayBoardsWithoutReportFlags(
  requestQuery: string,
  fixture: GraphqlFixtureFile,
  evidence: ReplayCompatibilityEvidence,
): { response: unknown } | null {
  const normalized = normalizeDocument(requestQuery);
  const pieces = normalized.split(BOARD_REPORT_FLAG_SELECTION);
  // Always the pair, in that order: a lone copy of either means some other change.
  if (pieces.length < 2) {
    return null;
  }
  if (normalized.split('openReportCount').length !== pieces.length) {
    return null;
  }
  if (normalized.split('viewerHasOpenReport').length !== pieces.length) {
    return null;
  }
  if (!isRecord(fixture.response) || fixture.response.data === undefined) {
    return null;
  }
  if (
    containsKey(fixture.response.data, 'openReportCount') ||
    containsKey(fixture.response.data, 'viewerHasOpenReport')
  ) {
    return null;
  }
  const withoutReportFlags = pieces.join('');
  // The request minus the pair has neither field left, so this cannot come back
  // here: it is the recorded document, or another adapter's change.
  const base =
    withoutReportFlags === normalizeDocument(fixture.query)
      ? { response: fixture.response }
      : replayCompatibleFixtureResponse(withoutReportFlags, fixture, evidence);
  if (!base || !isRecord(base.response)) {
    return null;
  }
  return { response: { ...base.response, data: withReportFlagsUnknown(base.response.data) } };
}

function withReportFlagsUnknown(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withReportFlagsUnknown);
  }
  if (!isRecord(value)) {
    return value;
  }
  const adapted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    adapted[key] = withReportFlagsUnknown(child);
  }
  if ('canEdit' in value) {
    adapted.openReportCount = null;
    adapted.viewerHasOpenReport = null;
  }
  return adapted;
}

function withStaffActionsOff(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withStaffActionsOff);
  }
  if (!isRecord(value)) {
    return value;
  }
  const adapted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    adapted[key] = withStaffActionsOff(child);
  }
  if ('canEdit' in value) {
    adapted.canDelete = false;
    adapted.canRemoveFromGym = false;
  }
  return adapted;
}

function withWallDeviceOff(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withWallDeviceOff);
  }
  if (!isRecord(value)) {
    return value;
  }
  const adapted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    adapted[key] = withWallDeviceOff(child);
    if (key === 'hasLeds') {
      adapted.litByWallDevice = false;
    }
  }
  return adapted;
}

function containsKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) {
    return value.some((element) => containsKey(element, key));
  }
  if (!isRecord(value)) {
    return false;
  }
  return key in value || Object.values(value).some((child) => containsKey(child, key));
}

/**
 * Every object that answers `isNoMatch` here is a tick or an ascent group, and
 * each of them now selects `characteristics` straight after it.
 */
function withNullCharacteristics(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withNullCharacteristics);
  }
  if (!isRecord(value)) {
    return value;
  }
  const adapted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    adapted[key] = withNullCharacteristics(child);
    if (key === 'isNoMatch') {
      adapted.characteristics = null;
    }
  }
  return adapted;
}

function toCanonicalValue(value: unknown): unknown {
  if (value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    // Array order is meaningful (it is an argument list), so only the elements
    // are canonicalised. A hole / explicit undefined becomes null, matching what
    // JSON.stringify would have done on the wire.
    return value.map((element) => (element === undefined ? null : toCanonicalValue(element)));
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const entry = source[key];
      // Dropped, not nulled: `{ limit: undefined }` and `{}` are the same
      // request, and must land on the same fixture.
      if (entry === undefined) {
        continue;
      }
      sorted[key] = toCanonicalValue(entry);
    }
    return sorted;
  }
  return value;
}

/**
 * JSON with every object's keys in sorted order, `undefined` properties dropped,
 * arrays left in order and `null` preserved. Two requests that differ only in
 * key order must hash the same, or a JS engine's property-insertion order would
 * decide whether a capture hits its fixture.
 */
export function canonicalJson(value: unknown): string {
  const canonical = toCanonicalValue(value);
  if (canonical === undefined) {
    return 'null';
  }
  return JSON.stringify(canonical) ?? 'null';
}

/**
 * Variable paths excluded from a fixture's key, per operation.
 *
 * THE RULE: only client-generated per-run values belong here — uuids minted on
 * the device, push/device tokens, wall-clock stamps. Never a data-shaping input
 * (a filter, a page cursor, a board scope, a sort). Stripping one of those would
 * collapse two genuinely different responses onto one fixture and the capture
 * would silently shoot the wrong data.
 *
 * Applied IDENTICALLY at record and replay time, so a recorded key and a replay
 * lookup can never disagree about what was ignored.
 */
export const IGNORED_VARIABLE_PATHS: Readonly<Record<string, readonly string[]>> = {
  // One APNs push token, four operation names. The JS twins live in
  // packages/mobile/src/lib/graphql/operations.ts; the Live Activity module
  // sends the same two mutations under its own names from Swift
  // (packages/mobile/modules/live-activity/ios/LiveActivityModule.swift).
  RegisterActivityPushToken: ['token'],
  UnregisterActivityPushToken: ['token'],
  RegisterToken: ['token'],
  UnregisterToken: ['token'],
};

/**
 * What a persisted fixture holds in place of an ignored path's value.
 *
 * An ignored path is hashed out of the key AND redacted from the bytes. The key
 * already ignores the value, so writing the live one would commit a per-run
 * credential to the repo for nothing; the variable itself stays present, since
 * a fixture that dropped it would no longer show what the app sends.
 */
export const REDACTED_PER_RUN_VALUE = '<redacted:per-run>';

function cloneJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneJsonValue);
  }
  if (typeof value === 'object' && value !== null) {
    const cloned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      cloned[key] = cloneJsonValue(entry);
    }
    return cloned;
  }
  return value;
}

function deleteDotPath(root: Record<string, unknown>, dotPath: string): void {
  const segments = dotPath.split('.');
  let cursor: Record<string, unknown> = root;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const next = cursor[segments[index]];
    // Tolerant by design: a path that does not exist in these variables is not
    // an error, it just means this call did not carry that field.
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      return;
    }
    cursor = next as Record<string, unknown>;
  }
  delete cursor[segments[segments.length - 1]];
}

function redactDotPath(root: Record<string, unknown>, dotPath: string): void {
  const segments = dotPath.split('.');
  let cursor: Record<string, unknown> = root;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const next = cursor[segments[index]];
    // Tolerant, exactly like deleteDotPath: a path this call did not carry is
    // not an error, and must not be invented by the redaction.
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      return;
    }
    cursor = next as Record<string, unknown>;
  }
  const leaf = segments[segments.length - 1];
  if (Object.hasOwn(cursor, leaf)) {
    cursor[leaf] = REDACTED_PER_RUN_VALUE;
  }
}

function ignoredPathsFor(operationName: string): readonly string[] {
  return Object.hasOwn(IGNORED_VARIABLE_PATHS, operationName) ? IGNORED_VARIABLE_PATHS[operationName] : [];
}

/** `variables` with this operation's ignored dot paths removed. Never mutates the input. */
export function stripIgnoredVariablePaths(operationName: string, variables: unknown): unknown {
  const ignoredPaths = ignoredPathsFor(operationName);
  if (ignoredPaths.length === 0) {
    return variables;
  }
  if (typeof variables !== 'object' || variables === null || Array.isArray(variables)) {
    return variables;
  }
  const stripped = cloneJsonValue(variables) as Record<string, unknown>;
  for (const dotPath of ignoredPaths) {
    deleteDotPath(stripped, dotPath);
  }
  return stripped;
}

/**
 * `variables` as they should be PERSISTED: every ignored path that this call
 * actually carried replaced by `REDACTED_PER_RUN_VALUE`. Never mutates the
 * input.
 *
 * The two-step rule, both halves applied at record time:
 *   1. `stripIgnoredVariablePaths` removes the path from the fixture KEY, so a
 *      later run with a different token still hits the same fixture.
 *   2. this replaces the value in the BYTES, so the recorded token is never
 *      committed.
 * Only the first is applied on replay — the key has to be computed the same way
 * on both sides, and replay writes nothing.
 */
export function redactIgnoredVariablePaths(operationName: string, variables: unknown): unknown {
  const ignoredPaths = ignoredPathsFor(operationName);
  if (ignoredPaths.length === 0) {
    return variables;
  }
  if (typeof variables !== 'object' || variables === null || Array.isArray(variables)) {
    return variables;
  }
  const redacted = cloneJsonValue(variables) as Record<string, unknown>;
  for (const dotPath of ignoredPaths) {
    redactDotPath(redacted, dotPath);
  }
  return redacted;
}

/**
 * A variable key that is itself a login secret's name, not merely a name that
 * mentions one. Anchored so it matches `password`, `secret`, `token`,
 * `credential` (and their plurals) exactly, or a `snake_case`-prefixed form
 * like `auth_token` — never a bare substring, so a legitimate counter like
 * `tokenCount` or a metadata field like `credentialsExpiry` does not sink an
 * otherwise-clean fixture.
 */
const SENSITIVE_VARIABLE_KEY_PATTERN = /(^|_)(password|secret|token|credential)s?$/i;

/**
 * Every variable key, at any depth (through nested objects and arrays), that
 * looks like it carries a login secret. `recordGraphql` calls this on every
 * response before writing a fixture: GraphQL is how this app forwards a
 * climber's Aurora board credentials (board login mutations take a
 * `password`), so — unlike header-derived tokens, which are caught by
 * `carriesSensitiveToken` — a secret can arrive as an ordinary request
 * variable and would otherwise be committed to the repo verbatim.
 *
 * A key already holding `REDACTED_PER_RUN_VALUE` is not reported: it carries no
 * secret any more, and refusing it would mean the Live Activity's push-token
 * mutations could never be recorded at all. Run this AFTER
 * `redactIgnoredVariablePaths`, so an ignored path is the only exemption and
 * every other `password`/`secret`/`token`/`credential` still refuses the
 * fixture.
 */
export function findSensitiveVariableKeys(variables: unknown): string[] {
  const sensitiveKeys = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const element of value) {
        walk(element);
      }
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_VARIABLE_KEY_PATTERN.test(key) && entry !== REDACTED_PER_RUN_VALUE) {
        sensitiveKeys.add(key);
      }
      walk(entry);
    }
  };
  walk(variables);
  return [...sensitiveKeys].sort();
}

// ---------------------------------------------------------------------------
// Pseudonymisation
// ---------------------------------------------------------------------------

/**
 * What a person's personal fields are called, grouped by the id field that says
 * WHICH person they belong to.
 *
 * THE RULE, and it is deliberately narrow: a field is personal only when it
 * appears on an object that also carries the group's id key. Nothing is matched
 * on its name alone. That is what keeps a climb's `name`, a playlist's `name`,
 * a board's `name` and a gym's `name` out of this — every one of them sits
 * beside an `id`/`uuid`, and none of them is a `displayName`.
 *
 * Deliberately NOT here, and the reasoning, because both look like near
 * misses:
 *
 *   - `setterUsername` / `setter_username` / `faUsername`. These are Aurora's
 *     public attribution on the CLIMB (the same string the Aurora apps and
 *     boardsesh.com's public climb pages render), not a field on a person
 *     object — and the object they sit on carries the id of the climber who
 *     LOGGED the tick, not of the setter, so there is no id to hash a stable
 *     pseudonym from. Rewriting them from the wrong id would give one setter a
 *     different name on every climb.
 *   - A beta link's `link`. It is a public Instagram post URL that carries no
 *     handle, and the recorded thumbnail fixture is keyed on its shortcode —
 *     rewriting it would break the static lookup for no privacy gain. The
 *     handle beside it (`foreignUsername`) IS rewritten; see
 *     `PSEUDONYMISED_HANDLE_ONLY_KEYS`.
 *   - Bare user ids (`ownerUserId`, `follower_id`, `socialEntityId`, …). They
 *     are opaque uuids, they are what a stable pseudonym hashes FROM, and
 *     replay needs them to keep matching the ids the app reasons about.
 */
export type PersonFieldGroup = {
  /** The key naming the person these fields describe. Its value must be a non-empty string. */
  idKey: string;
  /** Human-readable names. Rewritten to a two-word pseudonym. */
  displayNameKeys: readonly string[];
  /** Account handles. Rewritten to `climber_<6 hex>`. */
  handleKeys: readonly string[];
  /** Avatar / profile image URLs. Rewritten to `null` (the app renders initials). */
  avatarKeys: readonly string[];
  /** Email addresses. Rewritten to `climber_<6 hex>@pseudonymised.invalid`. */
  emailKeys: readonly string[];
};

/**
 * Ordered on purpose: the FIRST group whose id key is present claims a shared
 * field name. `userId` therefore beats `id` on an object carrying both (a
 * comment is `{ id, userId, displayName }` — the display name is the commenter's,
 * not the comment's).
 */
export const PSEUDONYMISED_PERSON_FIELDS: readonly PersonFieldGroup[] = [
  {
    idKey: 'userId',
    displayNameKeys: ['displayName', 'userDisplayName', 'userName'],
    handleKeys: ['username', 'handle', 'instagramHandle'],
    avatarKeys: ['avatarUrl', 'userAvatarUrl', 'userAvatar', 'profileImageUrl'],
    emailKeys: ['email', 'userEmail'],
  },
  {
    idKey: 'proposerId',
    displayNameKeys: ['proposerDisplayName'],
    handleKeys: [],
    avatarKeys: ['proposerAvatarUrl'],
    emailKeys: [],
  },
  {
    idKey: 'sentByUserId',
    displayNameKeys: ['sentByDisplayName'],
    handleKeys: [],
    avatarKeys: ['sentByAvatarUrl'],
    emailKeys: [],
  },
  {
    idKey: 'ownerId',
    displayNameKeys: ['ownerDisplayName', 'ownerName'],
    handleKeys: ['ownerUsername', 'ownerHandle'],
    avatarKeys: ['ownerAvatarUrl', 'ownerAvatar'],
    emailKeys: ['ownerEmail'],
  },
  {
    idKey: 'ownerUserId',
    displayNameKeys: ['ownerDisplayName', 'ownerName'],
    handleKeys: ['ownerUsername', 'ownerHandle'],
    avatarKeys: ['ownerAvatarUrl', 'ownerAvatar'],
    emailKeys: ['ownerEmail'],
  },
  {
    idKey: 'creatorId',
    displayNameKeys: ['creatorDisplayName', 'creatorName'],
    handleKeys: ['creatorUsername', 'creatorHandle'],
    avatarKeys: ['creatorAvatarUrl', 'creatorAvatar'],
    emailKeys: ['creatorEmail'],
  },
  {
    idKey: 'authorId',
    displayNameKeys: ['authorDisplayName', 'authorName'],
    handleKeys: ['authorUsername', 'authorHandle'],
    avatarKeys: ['authorAvatarUrl', 'authorAvatar'],
    emailKeys: ['authorEmail'],
  },
  {
    idKey: 'id',
    displayNameKeys: ['displayName'],
    handleKeys: ['username', 'handle', 'instagramHandle'],
    avatarKeys: ['avatarUrl', 'profileImageUrl'],
    emailKeys: ['email'],
  },
  {
    idKey: 'uuid',
    displayNameKeys: ['displayName'],
    handleKeys: ['username', 'handle', 'instagramHandle'],
    avatarKeys: ['avatarUrl', 'profileImageUrl'],
    emailKeys: ['email'],
  },
];

/**
 * Handles whose owner has NO id anywhere in the payload, so the handle itself
 * is the identity the pseudonym hashes from.
 *
 * Today that is one field: a beta link's `foreignUsername`, the Instagram
 * handle of whoever filmed the video. The link row carries `climbUuid`,
 * `tickUuid` and `boardId` — none of which is that person — so the id-group
 * rule above cannot reach it.
 *
 * Hashing a value onto a value is only idempotent if an already-rewritten one
 * is recognised and skipped, which `PSEUDONYM_HANDLE_PATTERN` does.
 */
export const PSEUDONYMISED_HANDLE_ONLY_KEYS: readonly string[] = ['foreignUsername'];

/**
 * Ids that name something other than a person, and are therefore left alone
 * exactly like our own account is. `00000000-…` is what the backend puts on a
 * board Boardsesh itself owns rather than a climber; pseudonymising it would
 * put "Granite Marmot" where the product name belongs.
 */
export const NON_PERSON_USER_IDS: readonly string[] = ['00000000-0000-0000-0000-000000000000'];

/**
 * The pseudonym word space: `<adjective> <noun>`, 1024 combinations.
 *
 * Fixed and exported because it is also the ORACLE — the drift-test guard asks
 * "is this display name one this repo could have generated?", and a name
 * outside the space is a real one that the rewrite missed. Keep both lists
 * obviously fictional and obviously climber-ish, and never remove an entry: a
 * committed fixture's pseudonym would stop being recognised.
 */
export const PSEUDONYM_ADJECTIVES: readonly string[] = [
  'Amber',
  'Basalt',
  'Bold',
  'Breezy',
  'Brisk',
  'Chalky',
  'Cheery',
  'Copper',
  'Crimpy',
  'Dusty',
  'Flinty',
  'Frosty',
  'Granite',
  'Gritty',
  'Hazel',
  'Keen',
  'Lanky',
  'Lucky',
  'Mossy',
  'Nimble',
  'Patient',
  'Plucky',
  'Quiet',
  'Rowdy',
  'Rusty',
  'Sandy',
  'Silent',
  'Slopey',
  'Spry',
  'Steady',
  'Sturdy',
  'Sunny',
];

export const PSEUDONYM_NOUNS: readonly string[] = [
  'Auklet',
  'Badger',
  'Beetle',
  'Bison',
  'Chough',
  'Crane',
  'Curlew',
  'Dipper',
  'Falcon',
  'Finch',
  'Fulmar',
  'Gecko',
  'Grouse',
  'Hare',
  'Heron',
  'Ibex',
  'Kestrel',
  'Lynx',
  'Magpie',
  'Mantis',
  'Marmot',
  'Newt',
  'Osprey',
  'Otter',
  'Pika',
  'Puffin',
  'Raven',
  'Shrike',
  'Sparrow',
  'Stoat',
  'Vole',
  'Wren',
];

/** The shape every pseudonymised handle takes. Also the drift-test guard's oracle. */
export const PSEUDONYM_HANDLE_PATTERN = /^climber_[0-9a-f]{6}$/;

/** The domain every pseudonymised email lands on. Reserved by RFC 2606, so it can never resolve. */
export const PSEUDONYM_EMAIL_DOMAIN = 'pseudonymised.invalid';

/**
 * FNV-1a, 32-bit.
 *
 * Hand-rolled rather than imported because this module is pure by contract (no
 * `node:crypto`, so the mobile drift test can import it), and the hash is not a
 * security boundary — it only has to be stable, so that the same climber gets
 * the same pseudonym in every fixture and the feed reads coherently. It is NOT
 * a one-way function: the pseudonyms are a de-identification of data we chose
 * to stop committing, not a cryptographic anonymisation of data we keep.
 */
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The stable two-word pseudonym for one identity. */
export function pseudonymDisplayName(identity: string): string {
  const hash = fnv1a32(identity);
  const adjective = PSEUDONYM_ADJECTIVES[hash % PSEUDONYM_ADJECTIVES.length];
  const noun = PSEUDONYM_NOUNS[Math.floor(hash / PSEUDONYM_ADJECTIVES.length) % PSEUDONYM_NOUNS.length];
  return `${adjective} ${noun}`;
}

/** The stable `climber_<6 hex>` handle for one identity. */
export function pseudonymHandle(identity: string): string {
  return `climber_${(fnv1a32(identity) >>> 8).toString(16).padStart(6, '0')}`;
}

/** The stable pseudonymous email for one identity. */
export function pseudonymEmail(identity: string): string {
  return `${pseudonymHandle(identity)}@${PSEUDONYM_EMAIL_DOMAIN}`;
}

const PSEUDONYM_ADJECTIVE_SET = new Set(PSEUDONYM_ADJECTIVES);
const PSEUDONYM_NOUN_SET = new Set(PSEUDONYM_NOUNS);

/** Whether a display name is one this repo could have generated. */
export function isPseudonymDisplayName(value: string): boolean {
  const words = value.split(' ');
  return words.length === 2 && PSEUDONYM_ADJECTIVE_SET.has(words[0]) && PSEUDONYM_NOUN_SET.has(words[1]);
}

/** Which flavour of personal field this is, and therefore what replaces it. */
export type PersonFieldKind = 'displayName' | 'handle' | 'avatar' | 'email';

/** What one personal field is replaced by. `null` for an avatar — the app renders initials. */
function pseudonymFor(kind: PersonFieldKind, identity: string): string | null {
  switch (kind) {
    case 'displayName':
      return pseudonymDisplayName(identity);
    case 'handle':
      return pseudonymHandle(identity);
    case 'email':
      return pseudonymEmail(identity);
    case 'avatar':
      return null;
  }
}

type PersonFieldVisitor = (visit: {
  /** The object the field sits on. Mutating `container[key]` rewrites the field. */
  container: Record<string, unknown>;
  key: string;
  kind: PersonFieldKind;
  /** What the pseudonym hashes from: the person's id, or the handle itself. */
  identity: string;
  /** Dotted path from the root, for a message that names the offending field. */
  path: string;
  /** The current value. Always a non-empty string — a null field has nothing to reveal. */
  value: string;
}) => void;

export type ScreenshotPersonOptions = {
  ownUserId: string | null;
  /** Additional test accounts explicitly approved for visible screenshot identity. Exact IDs only. */
  approvedTestUserIds?: readonly string[];
};

/** Walk non-approved people's fields using the same rules for rewrite and verification. */
function visitPersonFields(root: unknown, options: ScreenshotPersonOptions, visit: PersonFieldVisitor): void {
  const nonPersonIds = new Set(NON_PERSON_USER_IDS);
  const approvedTestUserIds = new Set(options.approvedTestUserIds ?? []);

  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((element, index) => walk(element, `${path}[${index}]`));
      return;
    }
    if (typeof node !== 'object' || node === null) {
      return;
    }
    const container = node as Record<string, unknown>;

    // A field name claimed by an earlier group is not offered to a later one,
    // so `displayName` on `{ id, userId, displayName }` belongs to `userId`.
    const claimed = new Set<string>();
    for (const group of PSEUDONYMISED_PERSON_FIELDS) {
      const personId = container[group.idKey];
      if (typeof personId !== 'string' || personId.length === 0) {
        continue;
      }
      const fields: { key: string; kind: PersonFieldKind }[] = [];
      const collect = (keys: readonly string[], kind: PersonFieldKind): void => {
        for (const key of keys) {
          if (claimed.has(key) || !Object.hasOwn(container, key)) {
            continue;
          }
          fields.push({ key, kind });
        }
      };
      collect(group.displayNameKeys, 'displayName');
      collect(group.handleKeys, 'handle');
      collect(group.avatarKeys, 'avatar');
      collect(group.emailKeys, 'email');
      if (fields.length === 0) {
        continue;
      }
      for (const field of fields) {
        claimed.add(field.key);
      }
      // Claimed first, then skipped: our own account's fields must not fall
      // through to a later group and be rewritten by it.
      if (personId === options.ownUserId || approvedTestUserIds.has(personId) || nonPersonIds.has(personId)) {
        continue;
      }
      for (const field of fields) {
        const value = container[field.key];
        if (typeof value !== 'string' || value.length === 0) {
          continue;
        }
        visit({ container, key: field.key, kind: field.kind, identity: personId, path: `${path}.${field.key}`, value });
      }
    }

    for (const key of PSEUDONYMISED_HANDLE_ONLY_KEYS) {
      if (claimed.has(key)) {
        continue;
      }
      const value = container[key];
      if (typeof value !== 'string' || value.length === 0) {
        continue;
      }
      // The handle IS the identity here, so an already-rewritten one would hash
      // onto a different pseudonym every pass. Recognise and leave it.
      if (PSEUDONYM_HANDLE_PATTERN.test(value)) {
        continue;
      }
      visit({ container, key, kind: 'handle', identity: value, path: `${path}.${key}`, value });
    }

    for (const [key, entry] of Object.entries(container)) {
      walk(entry, path ? `${path}.${key}` : key);
    }
  };

  walk(root, '');
}

/** What one `pseudonymiseResponse` pass changed. */
export type PseudonymiseResult = {
  /** A deep copy with every other climber's personal fields replaced. The input is never mutated. */
  response: unknown;
  /** How many DISTINCT people were rewritten. This is the `persons=` in the log line. */
  persons: number;
  /** How many individual fields were rewritten. */
  fields: number;
};

/**
 * Every other climber's personal fields in a recorded GraphQL response,
 * replaced by a stable stand-in. Our own account (`ownUserId`) and explicitly
 * approved test accounts remain as recorded for the screenshots.
 *
 * Deterministic: the pseudonym is a pure function of the person's id, so one
 * climber reads as the same person in every fixture and a session feed stays
 * coherent. Idempotent: running it again is a no-op, which is what lets the
 * one-off rewrite of the committed set (`scripts/screenshot-fixtures-pseudonymise.ts`)
 * be re-run safely.
 *
 * Applied at RECORD time by default (`--no-pseudonymise` opts out), so real
 * names never reach disk in the first place.
 */
export function pseudonymiseResponse(response: unknown, options: ScreenshotPersonOptions): PseudonymiseResult {
  const pseudonymised = cloneJsonValue(response);
  const identities = new Set<string>();
  let fields = 0;
  visitPersonFields(pseudonymised, options, ({ container, key, kind, identity, value }) => {
    const replacement = pseudonymFor(kind, identity);
    // Already pseudonymous: leave the bytes alone and do not count it, so a
    // second pass produces a byte-identical file and `persons=0`.
    if (replacement === value) {
      return;
    }
    container[key] = replacement;
    identities.add(identity);
    fields += 1;
  });
  return { response: pseudonymised, persons: identities.size, fields };
}

/**
 * Every personal field in `response` that still holds a real value — the exact
 * inverse of what `pseudonymiseResponse` would rewrite, as `path = value`
 * strings.
 *
 * The drift test runs this over the committed set so a fixture recorded with
 * `--no-pseudonymise`, or hand-edited, cannot land a real climber's name in the
 * repo unnoticed.
 */
export function findUnpseudonymisedPersonFields(response: unknown, options: ScreenshotPersonOptions): string[] {
  const offenders: string[] = [];
  visitPersonFields(response, options, ({ kind, path, value }) => {
    if (kind === 'displayName' && isPseudonymDisplayName(value)) {
      return;
    }
    if (kind === 'handle' && PSEUDONYM_HANDLE_PATTERN.test(value)) {
      return;
    }
    if (kind === 'email' && value.endsWith(`@${PSEUDONYM_EMAIL_DOMAIN}`)) {
      return;
    }
    // An avatar that reaches here is a non-empty string, and a pseudonymised
    // avatar is always `null` — so there is nothing to forgive.
    offenders.push(`${path} = ${JSON.stringify(value)}`);
  });
  return offenders;
}

export type GraphqlFixtureKey = {
  operationName: string;
  /** sha256 of the whitespace-normalised document. */
  documentHash: string;
  /** sha256 of the canonical JSON of the variables, ignored paths removed. */
  variablesHash: string;
};

/**
 * The two hashes that identify one recorded GraphQL response. Split on purpose:
 * the variables hash picks the fixture (and names its file), the document hash
 * then says whether the query the app is sending is still the query that was
 * recorded — the difference between "nobody recorded this" and "this drifted".
 */
export function graphqlFixtureKey(
  request: { operationName: string; query: string; variables?: unknown },
  sha256Hex: (text: string) => string,
): GraphqlFixtureKey {
  const strippedVariables = stripIgnoredVariablePaths(request.operationName, request.variables ?? {});
  return {
    operationName: request.operationName,
    documentHash: sha256Hex(normalizeDocument(request.query)),
    variablesHash: sha256Hex(canonicalJson(strippedVariables)),
  };
}

/**
 * A GraphQL name, by spec, starts with a letter or underscore and continues
 * with letters, digits and underscores — nothing else. So this is not a taste
 * choice: an `operationName` outside that shape did not come from a real
 * GraphQL client and is never a value this module may use to build a
 * filesystem path (`graphqlFixturePath` keys a fixture's directory on it).
 */
const OPERATION_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The operation this POST body is for: the explicit `operationName` field when
 * graphql-request sent one and it looks like a real GraphQL name, else the
 * name declared in the document itself. `null` means an anonymous operation,
 * which the app should never send.
 */
export function resolveOperationName(body: { operationName?: unknown; query?: unknown }): string | null {
  if (typeof body.operationName === 'string' && OPERATION_NAME_PATTERN.test(body.operationName)) {
    return body.operationName;
  }
  if (typeof body.query !== 'string') {
    return null;
  }
  const declared = body.query.match(/\b(query|mutation|subscription)\s+([A-Za-z_]\w*)/);
  return declared ? declared[2] : null;
}

/** Query parameters in a stable order, so `?size=64&v=3` and `?v=3&size=64` are one key. */
export function sortedQueryString(searchParams: Iterable<[string, string]>): string {
  return [...searchParams]
    .sort((left, right) => (left[0] === right[0] ? left[1].localeCompare(right[1]) : left[0].localeCompare(right[0])))
    .map(([name, paramValue]) => `${encodeURIComponent(name)}=${encodeURIComponent(paramValue)}`)
    .join('&');
}

/**
 * The on-disk name of a recorded static asset: 16 hex characters over the
 * ORIGINAL path and its sorted query. PROD answers `/static/*` with a 302 to a
 * CDN, so the recorder follows the redirect but must key by what the app asked
 * for, never by where it landed.
 */
export function staticFixtureKey(
  pathname: string,
  searchParams: Iterable<[string, string]>,
  sha256Hex: (text: string) => string,
): string {
  return sha256Hex(`${pathname}?${sortedQueryString(searchParams)}`).slice(0, STATIC_KEY_LENGTH);
}

// ---------------------------------------------------------------------------
// Batched operations
// ---------------------------------------------------------------------------

/**
 * How one batched operation's request ids line up with its recorded response
 * items, so replay can answer an id subset nobody recorded verbatim.
 *
 * Both paths are dot paths: `idsVariablePath` into the request `variables`,
 * `responseListPath` into the WHOLE recorded response body (the `data`
 * envelope included, since that is what a fixture stores).
 */
export type BatchedOperationSpec = {
  /** Dot path inside `variables` of the id list this batch asks for. */
  idsVariablePath: string;
  /** Dot path inside the recorded response body of the list of items. */
  responseListPath: string;
  /**
   * Field on each response item carrying the id it answers for, or `null` when
   * the response list holds the ids themselves (`favorites` answers with the
   * bare uuids of the requested climbs that are favourited).
   */
  responseIdField: string | null;
};

/**
 * Operations whose variables carry a LIST OF IDS assembled at runtime, so an
 * exact-variables key can never be stable for them.
 *
 * Every entry is a viewport batch: a chunk of whatever rows had mounted when
 * the batch flushed (`packages/mobile/src/lib/graphql/hooks/use-social.ts` for
 * the vote summaries, `fetchClimbStatsForClimbs` in
 * `packages/mobile/src/providers/board-adapter.tsx` for the stats, the logbook
 * and favourites reads behind every climb list for `GetTicks` and `Favorites`).
 * Replay is instant, so the app scrolls and flushes on a different schedule
 * than the recording did and asks for id subsets the recording never sent as
 * one batch.
 *
 * The fix is to key these by MEMBERSHIP: every recorded batch of the operation
 * is decomposed into id -> its recorded items, and a request is answered by
 * re-assembling the items for the ids it asked for. Everything OUTSIDE the id
 * list (a `boardName`, an `entityType`) still has to match exactly — those
 * shape the response, and composing across them would answer a Tension request
 * with Kilter rows.
 *
 * Adding one: read the operation document for the id list's path and the
 * response list's own id field, then confirm both against a committed fixture
 * (the drift test in
 * `packages/mobile/src/lib/graphql/__tests__/screenshot-fixture-drift.test.ts`
 * checks exactly that). Only add an operation whose response list is a per-id
 * lookup — never one whose items depend on the batch as a whole (a ranking, a
 * page, an aggregate over the set).
 */
export const BATCHED_OPERATIONS: Readonly<Record<string, BatchedOperationSpec>> = {
  // query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!)
  // — packages/shared/graphql/src/operations/climb-stats-for-angles.ts.
  // One climb yields one row PER ANGLE, so an id maps to many items.
  ClimbStatsForClimbs: {
    idsVariablePath: 'climbUuids',
    responseListPath: 'data.climbStatsForClimbs',
    responseIdField: 'climbUuid',
  },
  // query GetBulkVoteSummaries($input: BulkVoteSummaryInput!)
  // — packages/shared/graphql/src/operations/comments-votes.ts.
  GetBulkVoteSummaries: {
    idsVariablePath: 'input.entityIds',
    responseListPath: 'data.bulkVoteSummaries',
    responseIdField: 'entityId',
  },
  // query GetTicks($input: GetTicksInput!)
  // — packages/shared/graphql/src/operations/ticks.ts. The viewer's own ticks
  // on the listed climbs; one climb yields one row per tick.
  GetTicks: {
    idsVariablePath: 'input.climbUuids',
    responseListPath: 'data.ticks',
    responseIdField: 'climbUuid',
  },
  // query Favorites($boardName: String!, $climbUuids: [String!]!, $angle: Int!)
  // — packages/shared/graphql/src/operations/favorites.ts. Answers with the
  // subset of the requested uuids that are favourited, as bare strings.
  Favorites: {
    idsVariablePath: 'climbUuids',
    responseListPath: 'data.favorites',
    responseIdField: null,
  },
};

/** This operation's batch spec, or `null` when it is not a batched operation. */
export function batchedOperationSpec(operationName: string): BatchedOperationSpec | null {
  return Object.hasOwn(BATCHED_OPERATIONS, operationName) ? BATCHED_OPERATIONS[operationName] : null;
}

/** The value at `dotPath`, or `undefined` when any segment is missing or not an object. */
function readDotPath(root: unknown, dotPath: string): unknown {
  let cursor: unknown = root;
  for (const segment of dotPath.split('.')) {
    if (typeof cursor !== 'object' || cursor === null || Array.isArray(cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

/** Writes `value` at `dotPath`. False when a parent segment is missing, so the caller can bail. */
function setDotPath(root: Record<string, unknown>, dotPath: string, value: unknown): boolean {
  const segments = dotPath.split('.');
  let cursor: Record<string, unknown> = root;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const next = cursor[segments[index]];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      return false;
    }
    cursor = next as Record<string, unknown>;
  }
  cursor[segments[segments.length - 1]] = value;
  return true;
}

/**
 * The ids this request asks for, in request order. `null` when the variables do
 * not carry a list of strings there — a document that moved, or a call shaped
 * differently than the spec says — which leaves the request on the ordinary
 * exact-key path.
 */
export function batchRequestIds(spec: BatchedOperationSpec, variables: unknown): string[] | null {
  const ids = readDotPath(variables, spec.idsVariablePath);
  if (!Array.isArray(ids)) {
    return null;
  }
  if (!ids.every((id): id is string => typeof id === 'string')) {
    return null;
  }
  return ids;
}

/**
 * Everything about a batch request EXCEPT its ids, canonically. Two batches may
 * only be composed together when this matches: the id list is the part that
 * drifts with timing, the rest (`boardName`, `entityType`, a filter) shapes the
 * response.
 */
export function batchScopeKey(operationName: string, spec: BatchedOperationSpec, variables: unknown): string {
  const stripped = stripIgnoredVariablePaths(operationName, variables ?? {});
  if (typeof stripped !== 'object' || stripped === null || Array.isArray(stripped)) {
    return canonicalJson(stripped);
  }
  const withoutIds = cloneJsonValue(stripped) as Record<string, unknown>;
  deleteDotPath(withoutIds, spec.idsVariablePath);
  return canonicalJson(withoutIds);
}

/** The id one response item answers for, or `null` when the item does not carry one. */
function batchItemId(spec: BatchedOperationSpec, item: unknown): string | null {
  if (spec.responseIdField === null) {
    return typeof item === 'string' ? item : null;
  }
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return null;
  }
  const id = (item as Record<string, unknown>)[spec.responseIdField];
  return typeof id === 'string' ? id : null;
}

/**
 * One recorded batch decomposed into id -> the items recorded for it. `null`
 * when the response has no list at `responseListPath`.
 *
 * EVERY id the recording asked for is seeded, including the ones the backend
 * had nothing to say about: "this climb has no stats" is a recorded fact, not a
 * gap, and treating it as unrecorded would make that climb miss forever no
 * matter how often the set is re-recorded.
 */
export function indexBatchItemsById(
  spec: BatchedOperationSpec,
  recordedIds: readonly string[],
  response: unknown,
): Map<string, unknown[]> | null {
  const items = readDotPath(response, spec.responseListPath);
  if (!Array.isArray(items)) {
    return null;
  }
  const itemsById = new Map<string, unknown[]>();
  for (const id of recordedIds) {
    itemsById.set(id, []);
  }
  for (const item of items) {
    const id = batchItemId(spec, item);
    if (id === null) {
      continue;
    }
    const bucket = itemsById.get(id);
    if (bucket) {
      bucket.push(item);
    } else {
      itemsById.set(id, [item]);
    }
  }
  return itemsById;
}

/**
 * The recorded items for `requestedIds`, in request order, and the ids no
 * recorded batch covers.
 *
 * A REPEATED id contributes its rows once. `useQueries` chunks are built from a
 * list the app assembled itself, and nothing upstream promises that list holds
 * each id only once — a duplicate would otherwise return the same climb's rows
 * twice, which no real backend would ever answer.
 */
export function collectBatchItems(
  itemsById: ReadonlyMap<string, readonly unknown[]>,
  requestedIds: readonly string[],
): { items: unknown[]; unrecordedIds: string[]; answeredIds: string[] } {
  const items: unknown[] = [];
  const unrecordedIds: string[] = [];
  const answeredIds: string[] = [];
  const seenIds = new Set<string>();
  for (const requestedId of requestedIds) {
    if (seenIds.has(requestedId)) {
      continue;
    }
    seenIds.add(requestedId);
    const recordedItems = itemsById.get(requestedId);
    if (!recordedItems) {
      unrecordedIds.push(requestedId);
      continue;
    }
    answeredIds.push(requestedId);
    items.push(...recordedItems);
  }
  return { items, unrecordedIds, answeredIds };
}

/**
 * A recorded response's envelope with `items` in place of its item list, so a
 * composed answer is shaped exactly like a recorded one. `ok: false` when the
 * template does not carry that path — nothing composable, answer a miss.
 */
export function composeBatchedResponse(
  spec: BatchedOperationSpec,
  templateResponse: unknown,
  items: readonly unknown[],
): { ok: true; response: unknown } | { ok: false } {
  if (typeof templateResponse !== 'object' || templateResponse === null || Array.isArray(templateResponse)) {
    return { ok: false };
  }
  const composed = cloneJsonValue(templateResponse) as Record<string, unknown>;
  if (!setDotPath(composed, spec.responseListPath, [...items])) {
    return { ok: false };
  }
  return { ok: true, response: composed };
}

// ---------------------------------------------------------------------------
// Replay defaults
// ---------------------------------------------------------------------------

/** One operation replay may answer without a recording, and why that is honest. */
export type ReplayDefaultResponse = {
  /** The whole response body, `data` envelope included, as a fixture stores it. */
  response: unknown;
  /** Why this answer is true of the recording account whatever was recorded. */
  reason: string;
};

/**
 * Queries replay answers with a fixed body when the recorded set holds NO
 * fixture for them.
 *
 * A new query on a screen the capture visits is a replay miss on every run
 * until the set is re-recorded, and a re-record is an operational task against
 * PROD (see docs/qa/mobile-screenshot-fixtures.md). For a query whose honest
 * answer for the screenshots account never depends on what was recorded, that
 * cost buys nothing, so its answer is declared here instead.
 *
 * Only add a query when BOTH of these hold:
 *  - the answer is the same for the recording account on every screen (a
 *    capability flag, an empty inbox) — never a list or a count a screenshot
 *    shows;
 *  - the app already renders correctly on that answer.
 *
 * The moment a fixture for the operation is recorded, the default stops
 * applying and the ordinary keyed lookup takes over, changed variables
 * included. The drift test (`screenshot-fixture-drift.test.ts`) fails on an
 * entry the app no longer sends, on one that is also recorded, and on a body
 * that does not answer the current document.
 */
export const REPLAY_DEFAULT_RESPONSES: Readonly<Record<string, ReplayDefaultResponse>> = {
  QueueCapabilitiesProbe: {
    response: {
      data: { queueState: { fields: [] }, currentClimbChanged: { fields: [] } },
    },
    reason: 'recorded queue sessions retain legacy documents without additive server capabilities',
  },
  PrivacySettings: {
    response: {
      data: {
        privacySettings: {
          isPrivate: false,
          privacyRevision: 0,
          defaultSessionAudience: 'public',
          anonymousOnForeignBoards: false,
          enabled: false,
        },
      },
    },
    reason: 'privacy rollout is disabled for the existing screenshot capture account',
  },
  // query ProfileAdminFlag — packages/mobile/src/lib/graphql/operations.ts.
  // `useCatalogQuerySourceState` asks it for every board that is not
  // downloaded, so it fires on most captured screens. `useIsAdmin` reads a
  // null profile as "not an admin", the same answer the server gives the
  // screenshots account.
  ProfileAdminFlag: {
    response: { data: { profile: null } },
    reason: 'the screenshots account is not an admin',
  },
  // Historical sessions predate server workouts. Crew headline batches now
  // have genuine recordings in the pinned overlay and require exact coverage.
  GetSessionWorkouts: {
    response: { data: { sessionWorkouts: [] } },
    reason: 'no recorded session followed a workout stored on the server',
  },
  // query GetPartnerAppsEnabled — packages/shared/graphql/src/operations/connected-apps.ts
  // (#6981 F16). The create-climb editor and the Spraywall visibility controls
  // ask it whether to mention connected apps. Partner apps are off in production,
  // where the set is recorded, and both screens draw exactly as before on false.
  GetPartnerAppsEnabled: {
    response: { data: { partnerAppsEnabled: false } },
    reason: 'partner apps are off in production, where the set is recorded',
  },
  // query GetUserPublicPlaylists — packages/shared/graphql/src/operations/playlists.ts
  // (#8387). The captured profile Progress tab mounts the Playlists shelf, which
  // renders nothing for an empty answer, so the profile shots draw exactly as
  // they were recorded. The pinned set predates the query; record it in the next
  // re-record once the backend that answers it is in production.
  GetUserPublicPlaylists: {
    response: { data: { userPublicPlaylists: { playlists: [], totalCount: 0, hasMore: false } } },
    reason: 'the profile Playlists shelf is newer than the recorded set and hides when empty',
  },
  // query GetNewBenchmarksForMe — packages/shared/graphql/src/operations/new-benchmarks.ts.
  // Home's New benchmarks shelf asks it on every captured Home. Its answer moves
  // every night with the benchmark ledger, so a recorded copy would date the
  // store shots; with no shelf the shelf draws nothing and Home looks as it did.
  GetNewBenchmarksForMe: {
    response: { data: { newBenchmarksForMe: [] } },
    reason: 'the shelf changes nightly with the benchmark ledger; the store shots show Home without it',
  },
  // query GetMyDraftClimbCount — packages/shared/graphql/src/operations/playlists.ts.
  // The Climbs menu's "My drafts (N)" row and My climbs' "· N drafts" read it.
  // At 0 the row hides and the hero reads
  // "N climbs", exactly as the screens were recorded. The pinned set predates the
  // query; record it in the next re-record once the backend that answers it is in
  // production.
  GetMyDraftClimbCount: {
    response: { data: { myDraftClimbCount: 0 } },
    reason: 'the drafts count is newer than the recorded set and every captured screen hides it at zero',
  },
};

/** This operation's replay default, or `null` when it has none. */
export function replayDefaultResponse(operationName: string): ReplayDefaultResponse | null {
  return Object.hasOwn(REPLAY_DEFAULT_RESPONSES, operationName) ? REPLAY_DEFAULT_RESPONSES[operationName] : null;
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

export const SCREENSHOT_FIXTURE_FORMAT_VERSION = 1 as const;

export type GraphqlManifestEntry = {
  operationName: string;
  documentHash: string;
  variablesHash: string;
  /** Path relative to the fixtures dir, e.g. `graphql/SyncTicks/3f2a1b9c0d11.json`. */
  file: string;
};

export type StaticManifestEntry = {
  /** The pathname the app asked for, e.g. `/static/avatars/abc.jpg`. */
  path: string;
  /** The sorted query string, without the leading `?`. Empty when there was none. */
  query: string;
  /** Path relative to the fixtures dir, e.g. `static/6f1c….jpg`. */
  file: string;
  contentType: string;
  bytes: number;
  /** Genuine bounded application error; absent retains the existing HTTP 200 contract. */
  response?: {
    status: 400;
    recordedAt: string;
    sha256: string;
    sources: Array<{ file: string; sha256: string }>;
  };
};

/** Optional replay scenario that enables the shared-session Android captures. */
export type ScreenshotCaptureScenario = {
  sharedSessionId: string;
  /** Populated historical recap for the three-screen, all-board logbook slide. */
  profileSessionId?: string;
  /** Ordered selectors: the original board captures first, then optional extra boards. */
  boards: string[];
  cpp?: import('./screenshot-cpp').CppCaptureCoverage;
};

export type ScreenshotFixtureManifest = {
  formatVersion: 1;
  /**
   * The instant the NEWEST fixture in this set was recorded — not when the
   * recorder started. A capture runs 20+ minutes, so a start-stamped value
   * reads as older than most of the set it describes.
   */
  recordedAt: string;
  /** The instant the capture pretends it is, so relative dates in the UI freeze. */
  frozenNow: string;
  /** The backend these fixtures came from. */
  upstream: string;
  /** The account the recording signed in as; replay only accepts this email. */
  accountEmail: string;
  /**
   * The `sub` claim of the jwt that account was issued — the user id the app
   * reads back out of its own token (`packages/mobile/src/lib/jwt-user-id.ts`).
   * Replay mints a synthetic jwt carrying this id, so screens that classify
   * data as "yours" behave as they did when the fixtures were recorded. The
   * live token is decoded in memory and NEVER written; only this id is.
   */
  accountUserId: string;
  /** Additional test-account UUIDs explicitly approved for display; never inferred from names or emails. */
  approvedTestUserIds?: string[];
  /** Which capture flow was recorded (`app-store`, `onboarding`, …). */
  flow: string;
  capture?: ScreenshotCaptureScenario;
  graphql: GraphqlManifestEntry[];
  static: StaticManifestEntry[];
};

export function emptyManifest(fields: {
  recordedAt: string;
  frozenNow: string;
  upstream: string;
  accountEmail: string;
  accountUserId: string;
  flow: string;
}): ScreenshotFixtureManifest {
  return {
    formatVersion: SCREENSHOT_FIXTURE_FORMAT_VERSION,
    recordedAt: fields.recordedAt,
    frozenNow: fields.frozenNow,
    upstream: fields.upstream,
    accountEmail: fields.accountEmail,
    accountUserId: fields.accountUserId,
    flow: fields.flow,
    graphql: [],
    static: [],
  };
}

/**
 * Entry lists and approved account IDs in a stable order, so re-recording an unchanged capture
 * produces a byte-identical manifest and the diff shows only what moved.
 */
export function sortManifestEntries(manifest: ScreenshotFixtureManifest): ScreenshotFixtureManifest {
  return {
    ...manifest,
    ...(manifest.approvedTestUserIds ? { approvedTestUserIds: [...manifest.approvedTestUserIds].sort() } : {}),
    graphql: [...manifest.graphql].sort((left, right) =>
      left.operationName === right.operationName
        ? left.variablesHash.localeCompare(right.variablesHash)
        : left.operationName.localeCompare(right.operationName),
    ),
    static: [...manifest.static].sort((left, right) =>
      left.path === right.path ? left.query.localeCompare(right.query) : left.path.localeCompare(right.path),
    ),
  };
}

export type GraphqlFixtureFile = {
  formatVersion: 1;
  operationName: string;
  documentHash: string;
  variablesHash: string;
  /** The document as recorded, kept so a drift can be diffed by eye. */
  query: string;
  variables: unknown;
  /** The upstream's whole JSON body, `errors` and all. */
  response: unknown;
  status: number;
  recordedAt: string;
  upstream: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function captureScenarioProblem(capture: unknown): string | null {
  if (!isRecord(capture)) {
    return 'capture must be an object';
  }
  if (
    capture.profileSessionId !== undefined &&
    (typeof capture.profileSessionId !== 'string' ||
      capture.profileSessionId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(capture.profileSessionId))
  ) {
    return 'capture.profileSessionId must be a UUID';
  }
  if (
    typeof capture.sharedSessionId !== 'string' ||
    capture.sharedSessionId.length !== 36 ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(capture.sharedSessionId)
  ) {
    return 'capture.sharedSessionId must be a UUID';
  }
  if (!Array.isArray(capture.boards) || capture.boards.length < 2) {
    return 'capture.boards must contain at least two board selectors';
  }
  for (const [index, selector] of capture.boards.entries()) {
    if (
      typeof selector !== 'string' ||
      selector.trim().length === 0 ||
      selector.includes('|') ||
      /\p{Cc}/u.test(selector)
    ) {
      return `capture.boards[${index}] must be a non-empty selector without control characters or |`;
    }
  }
  return null;
}

/**
 * A manifest `file` is joined onto `fixturesDir` and read straight off disk, so
 * it must be a plain relative path that cannot leave the tree it was recorded
 * into: no absolute path, no backslash (a Windows separator `path.join` would
 * not normalise away on POSIX), no `..` segment, and it must actually sit
 * under the subtree it claims to (`graphql/` or `static/`). Returns the rule
 * that failed, or `null` when the path is safe.
 */
function unsafeFixtureFileRule(file: string, requiredPrefix: 'graphql/' | 'static/'): string | null {
  if (file.startsWith('/')) {
    return 'must not be an absolute path';
  }
  if (file.includes('\\')) {
    return 'must not contain a backslash';
  }
  if (file.split('/').includes('..')) {
    return 'must not contain a ".." segment';
  }
  if (!file.startsWith(requiredPrefix)) {
    return `must start with "${requiredPrefix}"`;
  }
  return null;
}

function graphqlEntryProblem(entry: unknown, index: number): string | null {
  if (!isRecord(entry)) {
    return `graphql[${index}] is not an object`;
  }
  if (!isNonEmptyString(entry.operationName)) {
    return `graphql[${index}].operationName must be a non-empty string`;
  }
  if (!isNonEmptyString(entry.documentHash)) {
    return `graphql[${index}].documentHash must be a non-empty string`;
  }
  if (!isNonEmptyString(entry.variablesHash)) {
    return `graphql[${index}].variablesHash must be a non-empty string`;
  }
  if (!isNonEmptyString(entry.file)) {
    return `graphql[${index}].file must be a non-empty string`;
  }
  const fileRule = unsafeFixtureFileRule(entry.file, 'graphql/');
  if (fileRule) {
    return `graphql[${index}].file ${fileRule}`;
  }
  return null;
}

function staticEntryProblem(entry: unknown, index: number): string | null {
  if (!isRecord(entry)) {
    return `static[${index}] is not an object`;
  }
  if (!isNonEmptyString(entry.path)) {
    return `static[${index}].path must be a non-empty string`;
  }
  if (typeof entry.query !== 'string') {
    return `static[${index}].query must be a string`;
  }
  if (!isNonEmptyString(entry.file)) {
    return `static[${index}].file must be a non-empty string`;
  }
  const fileRule = unsafeFixtureFileRule(entry.file, 'static/');
  if (fileRule) {
    return `static[${index}].file ${fileRule}`;
  }
  if (!isNonEmptyString(entry.contentType)) {
    return `static[${index}].contentType must be a non-empty string`;
  }
  if (typeof entry.bytes !== 'number' || !Number.isInteger(entry.bytes) || entry.bytes < 0) {
    return `static[${index}].bytes must be a non-negative integer`;
  }
  if (entry.response !== undefined) {
    const response = entry.response;
    if (
      entry.path !== '/api/internal/board-render' ||
      entry.contentType !== 'application/json' ||
      entry.bytes < 1 ||
      entry.bytes > 1024 ||
      !isRecord(response) ||
      Object.keys(entry).sort().join(',') !== 'bytes,contentType,file,path,query,response' ||
      Object.keys(response).sort().join(',') !== 'recordedAt,sha256,sources,status' ||
      response.status !== 400 ||
      typeof response.recordedAt !== 'string' ||
      !Number.isFinite(Date.parse(response.recordedAt)) ||
      typeof response.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(response.sha256) ||
      !Array.isArray(response.sources) ||
      response.sources.length < 3 ||
      response.sources.length > 4 ||
      response.sources.some(
        (source) =>
          !isRecord(source) ||
          Object.keys(source).sort().join(',') !== 'file,sha256' ||
          typeof source.file !== 'string' ||
          !/^graphql\/(?:GetMyBoards|JoinSession|QueueUpdates)\/[a-f0-9]{16}\.json$/.test(source.file) ||
          typeof source.sha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(source.sha256),
      )
    ) {
      return `static[${index}].response is not a bounded CPP application failure`;
    }
  }
  return null;
}

export type ScreenshotFixtureManifestValidation =
  | { ok: true; manifest: ScreenshotFixtureManifest }
  | { ok: false; reason: string };

/**
 * Structurally validate a parsed manifest. Hand-rolled like the board-snapshot
 * validator next door, and for the same reason: a capture that silently replays
 * half a fixture set is worse than one that refuses to start, so every field is
 * checked and the reason names the field that failed.
 */
export function validateScreenshotFixtureManifest(value: unknown): ScreenshotFixtureManifestValidation {
  if (!isRecord(value)) {
    return { ok: false, reason: 'manifest is not a JSON object' };
  }
  if (value.formatVersion !== SCREENSHOT_FIXTURE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: `formatVersion must be ${SCREENSHOT_FIXTURE_FORMAT_VERSION}, got ${JSON.stringify(value.formatVersion)}`,
    };
  }
  if (!isNonEmptyString(value.recordedAt)) {
    return { ok: false, reason: 'recordedAt must be a non-empty string' };
  }
  if (!isNonEmptyString(value.frozenNow)) {
    return { ok: false, reason: 'frozenNow must be a non-empty string' };
  }
  if (!isNonEmptyString(value.upstream)) {
    return { ok: false, reason: 'upstream must be a non-empty string' };
  }
  if (typeof value.accountEmail !== 'string') {
    return { ok: false, reason: 'accountEmail must be a string' };
  }
  if (typeof value.accountUserId !== 'string') {
    return { ok: false, reason: 'accountUserId must be a string' };
  }
  if (value.approvedTestUserIds !== undefined) {
    if (
      !Array.isArray(value.approvedTestUserIds) ||
      value.approvedTestUserIds.some(
        (userId) =>
          typeof userId !== 'string' ||
          userId.length !== 36 ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId),
      ) ||
      new Set(value.approvedTestUserIds).size !== value.approvedTestUserIds.length
    ) {
      return { ok: false, reason: 'approvedTestUserIds must be an array of unique lowercase UUIDs' };
    }
  }
  if (typeof value.flow !== 'string') {
    return { ok: false, reason: 'flow must be a string' };
  }
  if (value.capture !== undefined) {
    const problem = captureScenarioProblem(value.capture);
    if (problem) {
      return { ok: false, reason: problem };
    }
  }
  if (!Array.isArray(value.graphql)) {
    return { ok: false, reason: 'graphql must be an array' };
  }
  if (!Array.isArray(value.static)) {
    return { ok: false, reason: 'static must be an array' };
  }
  for (const [index, entry] of value.graphql.entries()) {
    const problem = graphqlEntryProblem(entry, index);
    if (problem) {
      return { ok: false, reason: problem };
    }
  }
  for (const [index, entry] of value.static.entries()) {
    const problem = staticEntryProblem(entry, index);
    if (problem) {
      return { ok: false, reason: problem };
    }
  }
  return { ok: true, manifest: value as ScreenshotFixtureManifest };
}

// ---------------------------------------------------------------------------
// Log grammar
// ---------------------------------------------------------------------------

export type GraphqlMissReason = 'no-fixture' | 'document-changed' | 'anonymous-operation' | 'unreadable-fixture';

const GRAPHQL_MISS_REASONS: readonly GraphqlMissReason[] = [
  'no-fixture',
  'document-changed',
  'anonymous-operation',
  'unreadable-fixture',
];

/**
 * How much of a miss's canonical variables JSON reaches the log line.
 *
 * The line used to carry only the 12-character variables hash, which meant
 * diagnosing a miss from a CI artifact came down to brute-forcing the hash
 * offline. The variables themselves are the answer to "what did the app
 * actually ask for", so they go in the line — truncated, because a batch of 28
 * uuids is not worth 1 kB of log per miss.
 */
export const MISS_VARIABLES_LOG_LIMIT = 600;

/** How many uncovered ids a composed hit names before it stops. */
export const UNCOVERED_IDS_LOG_LIMIT = 10;

/**
 * The variables of a miss, canonically and with the ignored paths stripped —
 * exactly what the fixture key was computed over, so the line explains its own
 * hash. Elided past `MISS_VARIABLES_LOG_LIMIT`.
 */
export function formatMissVariables(operationName: string, variables: unknown): string {
  const canonical = canonicalJson(stripIgnoredVariablePaths(operationName, variables ?? {}));
  return canonical.length <= MISS_VARIABLES_LOG_LIMIT ? canonical : `${canonical.slice(0, MISS_VARIABLES_LOG_LIMIT)}…`;
}

/** The uncovered ids a composed hit names, capped. */
export function cappedUncoveredIds(ids: readonly string[]): string[] {
  return ids.slice(0, UNCOVERED_IDS_LOG_LIMIT);
}

/**
 * One line of the backend log, parsed. The server never writes a line by hand —
 * it builds one of these and calls `formatScreenshotBackendLine`, so the parser
 * below and the producer cannot drift.
 */
export type ScreenshotBackendLogLine =
  | {
      event: 'ready';
      mode: ScreenshotBackendMode;
      port: number;
      fixturesDir: string;
      frozenNow: string;
      graphqlCount: number;
      staticCount: number;
    }
  | {
      event: 'hit';
      kind: 'graphql';
      operationName: string;
      hash12: string;
      /**
       * How many requested ids a batched hit was composed from recorded
       * batches (see `BATCHED_OPERATIONS`). `null` for an ordinary
       * exact-key hit, which is every non-batched operation. `0` is a batch
       * where no requested id was covered, answered with an empty list.
       */
      composed: number | null;
      /** How many requested ids no recorded batch covered. 0 on any other hit. */
      uncoveredCount: number;
      /** Up to `UNCOVERED_IDS_LOG_LIMIT` of those ids, for the note. */
      uncoveredIds: readonly string[];
    }
  /**
   * An operation with no recorded fixture at all, answered with its declared
   * `REPLAY_DEFAULT_RESPONSES` entry. Its own event rather than a hit: it
   * proves nothing about the recorded set, so it must not count toward "the
   * app reached the replay backend".
   */
  | { event: 'default'; operationName: string; hash12: string }
  | { event: 'hit'; kind: 'static'; subject: string }
  | { event: 'hit'; kind: 'auth'; route: AuthRoute }
  | {
      event: 'miss';
      kind: 'graphql';
      operationName: string;
      hash12: string;
      reason: GraphqlMissReason;
      /** Canonical variables JSON, ignored paths stripped — see `formatMissVariables`. */
      variables: string;
    }
  | { event: 'miss'; kind: 'static'; subject: string }
  | { event: 'miss'; kind: 'route'; method: string; path: string }
  | { event: 'miss'; kind: 'auth'; email: string; expectedEmail: string }
  | { event: 'recorded'; kind: 'graphql'; operationName: string; hash12: string; file: string }
  | { event: 'recorded'; kind: 'static'; subject: string; file: string }
  | { event: 'duplicate'; operationName: string; hash12: string }
  /** `detail` is `status=<n>` or `code=INTERNAL_SERVER_ERROR`. */
  | { event: 'upstream-error'; operationName: string; detail: string }
  | { event: 'redacted'; operationName: string }
  /**
   * Other climbers' names/handles/avatars in this response were replaced by
   * stand-ins before it was written (see `pseudonymiseResponse`). `persons` is
   * how many DISTINCT people were rewritten. Emitted only when something
   * changed, and NEVER a problem line — it is the recorder doing its job.
   */
  | { event: 'pseudonymised'; operationName: string; hash12: string; persons: number }
  /** `note` is the free-text tail, e.g. `seen with 21 distinct variable sets`. */
  | { event: 'note'; operationName: string; note: string }
  | { event: 'ws-ack' }
  | { event: 'ws-subscribe'; operationName: string }
  /** A frame the `ws` server rejected (bad RSV bits, an unmasked client frame, …). Never a problem line: one bad client did not take the server down. */
  | { event: 'ws-error'; message: string };

/** The two replay auth routes a hit can be logged against. */
export type AuthRoute = 'credentials' | 'refresh';

/** How many recorded variants of one operation is enough to be worth a second look. */
export const VARIANT_COUNT_NOTE_THRESHOLD = 20;

/** Fixtures past this size are worth a note — something is being recorded that no screenshot needs. */
export const FIXTURE_SIZE_NOTE_BYTES = 2 * 1024 * 1024;

export function variantCountNote(variantCount: number): string {
  return `seen with ${variantCount} distinct variable sets`;
}

export function fixtureSizeNote(bytes: number): string {
  return `fixture is ${bytes} bytes, over the ${FIXTURE_SIZE_NOTE_BYTES} byte budget`;
}

export function formatScreenshotBackendLine(line: ScreenshotBackendLogLine): string {
  const body = ((): string => {
    switch (line.event) {
      case 'ready':
        return `READY mode=${line.mode} port=${line.port} fixtures=${line.fixturesDir} frozenNow=${line.frozenNow} graphql=${line.graphqlCount} static=${line.staticCount}`;
      case 'hit':
        switch (line.kind) {
          case 'graphql': {
            if (line.composed === null) {
              return `HIT graphql ${line.operationName} ${line.hash12}`;
            }
            const uncovered =
              line.uncoveredCount > 0 ? ` uncovered=${line.uncoveredCount} ids=${line.uncoveredIds.join(',')}` : '';
            return `HIT graphql ${line.operationName} ${line.hash12} composed=${line.composed}${uncovered}`;
          }
          case 'static':
            return `HIT static ${line.subject}`;
          case 'auth':
            return `HIT auth ${line.route}`;
        }
        break;
      case 'default':
        return `DEFAULT graphql ${line.operationName} ${line.hash12}`;
      case 'miss':
        switch (line.kind) {
          case 'graphql':
            return `MISS graphql ${line.operationName} ${line.hash12} reason=${line.reason} variables=${line.variables}`;
          case 'static':
            return `MISS static ${line.subject}`;
          case 'route':
            return `MISS route ${line.method} ${line.path}`;
          case 'auth':
            return `MISS auth email=${line.email} expected=${line.expectedEmail}`;
        }
        break;
      case 'recorded':
        return line.kind === 'graphql'
          ? `RECORDED graphql ${line.operationName} ${line.hash12} -> ${line.file}`
          : `RECORDED static ${line.subject} -> ${line.file}`;
      case 'duplicate':
        return `DUP graphql ${line.operationName} ${line.hash12}`;
      case 'upstream-error':
        return `UPSTREAM-ERROR graphql ${line.operationName} ${line.detail}`;
      case 'redacted':
        return `REDACTED graphql ${line.operationName}`;
      case 'pseudonymised':
        return `PSEUDONYMISED graphql ${line.operationName} ${line.hash12} persons=${line.persons}`;
      case 'note':
        return `NOTE graphql ${line.operationName} ${line.note}`;
      case 'ws-ack':
        return 'WS connection_init ack';
      case 'ws-subscribe':
        return `WS subscribe ${line.operationName}`;
      case 'ws-error':
        return `WS error ${line.message}`;
    }
    // Unreachable while the union above is exhaustive; kept so a future variant
    // fails loudly here rather than logging `undefined`.
    throw new Error(`unhandled screenshot backend log line: ${JSON.stringify(line)}`);
  })();
  return `${SCREENSHOT_BACKEND_LOG_PREFIX} ${body}`;
}

const READY_PATTERN =
  /^READY mode=(replay|record) port=(\d+) fixtures=(.+) frozenNow=(\S+) graphql=(\d+) static=(\d+)$/;
const HIT_GRAPHQL_PATTERN = /^HIT graphql (\S+) (\S+)(?: composed=(\d+)(?: uncovered=(\d+) ids=(.*))?)?$/;
const HIT_STATIC_PATTERN = /^HIT static (\S+)$/;
const HIT_AUTH_PATTERN = /^HIT auth (\S+)$/;
const DEFAULT_GRAPHQL_PATTERN = /^DEFAULT graphql (\S+) (\S+)$/;
// `variables=` takes the rest of the line (single-line JSON) and stays optional
// so a hash-only line still parses — an unparsed MISS line would vanish from
// `findScreenshotBackendProblems` and pass a broken capture.
const MISS_GRAPHQL_PATTERN = /^MISS graphql (\S+) (\S+) reason=([a-z-]+)(?: variables=(.*))?$/;
const MISS_STATIC_PATTERN = /^MISS static (\S+)$/;
const MISS_ROUTE_PATTERN = /^MISS route (\S+) (\S+)$/;
const MISS_AUTH_PATTERN = /^MISS auth email=(\S*) expected=(\S*)$/;
const RECORDED_GRAPHQL_PATTERN = /^RECORDED graphql (\S+) (\S+) -> (\S+)$/;
const RECORDED_STATIC_PATTERN = /^RECORDED static (\S+) -> (\S+)$/;
const DUP_PATTERN = /^DUP graphql (\S+) (\S+)$/;
const UPSTREAM_ERROR_PATTERN = /^UPSTREAM-ERROR graphql (\S+) (\S+)$/;
const REDACTED_PATTERN = /^REDACTED graphql (\S+)$/;
const PSEUDONYMISED_PATTERN = /^PSEUDONYMISED graphql (\S+) (\S+) persons=(\d+)$/;
const NOTE_PATTERN = /^NOTE graphql (\S+) (.+)$/;
const WS_SUBSCRIBE_PATTERN = /^WS subscribe (\S+)$/;
const WS_ERROR_PATTERN = /^WS error (.+)$/;

function isGraphqlMissReason(value: string): value is GraphqlMissReason {
  return (GRAPHQL_MISS_REASONS as readonly string[]).includes(value);
}

function isAuthRoute(value: string): value is AuthRoute {
  return value === 'credentials' || value === 'refresh';
}

/** Parse one log line, or `null` when it is not one of ours. */
export function parseScreenshotBackendLogLine(line: string): ScreenshotBackendLogLine | null {
  const prefixIndex = line.indexOf(SCREENSHOT_BACKEND_LOG_PREFIX);
  if (prefixIndex === -1) {
    return null;
  }
  // Sliced rather than anchored: the capture log is a tee of Metro/child output,
  // so our line often arrives behind a timestamp or a stream tag.
  const body = line.slice(prefixIndex + SCREENSHOT_BACKEND_LOG_PREFIX.length).trim();

  const ready = READY_PATTERN.exec(body);
  if (ready) {
    return {
      event: 'ready',
      mode: ready[1] === 'record' ? 'record' : 'replay',
      port: Number(ready[2]),
      fixturesDir: ready[3],
      frozenNow: ready[4],
      graphqlCount: Number(ready[5]),
      staticCount: Number(ready[6]),
    };
  }

  const hitGraphql = HIT_GRAPHQL_PATTERN.exec(body);
  if (hitGraphql) {
    const uncoveredIds = hitGraphql[5];
    return {
      event: 'hit',
      kind: 'graphql',
      operationName: hitGraphql[1],
      hash12: hitGraphql[2],
      composed: hitGraphql[3] === undefined ? null : Number(hitGraphql[3]),
      uncoveredCount: hitGraphql[4] === undefined ? 0 : Number(hitGraphql[4]),
      uncoveredIds: uncoveredIds === undefined || uncoveredIds.length === 0 ? [] : uncoveredIds.split(','),
    };
  }

  const hitStatic = HIT_STATIC_PATTERN.exec(body);
  if (hitStatic) {
    return { event: 'hit', kind: 'static', subject: hitStatic[1] };
  }

  const hitAuth = HIT_AUTH_PATTERN.exec(body);
  if (hitAuth && isAuthRoute(hitAuth[1])) {
    return { event: 'hit', kind: 'auth', route: hitAuth[1] };
  }

  const defaulted = DEFAULT_GRAPHQL_PATTERN.exec(body);
  if (defaulted) {
    return { event: 'default', operationName: defaulted[1], hash12: defaulted[2] };
  }

  const missGraphql = MISS_GRAPHQL_PATTERN.exec(body);
  if (missGraphql && isGraphqlMissReason(missGraphql[3])) {
    return {
      event: 'miss',
      kind: 'graphql',
      operationName: missGraphql[1],
      hash12: missGraphql[2],
      reason: missGraphql[3],
      variables: missGraphql[4] ?? '',
    };
  }

  const missStatic = MISS_STATIC_PATTERN.exec(body);
  if (missStatic) {
    return { event: 'miss', kind: 'static', subject: missStatic[1] };
  }

  const missRoute = MISS_ROUTE_PATTERN.exec(body);
  if (missRoute) {
    return { event: 'miss', kind: 'route', method: missRoute[1], path: missRoute[2] };
  }

  const missAuth = MISS_AUTH_PATTERN.exec(body);
  if (missAuth) {
    return { event: 'miss', kind: 'auth', email: missAuth[1], expectedEmail: missAuth[2] };
  }

  const recordedGraphql = RECORDED_GRAPHQL_PATTERN.exec(body);
  if (recordedGraphql) {
    return {
      event: 'recorded',
      kind: 'graphql',
      operationName: recordedGraphql[1],
      hash12: recordedGraphql[2],
      file: recordedGraphql[3],
    };
  }

  const recordedStatic = RECORDED_STATIC_PATTERN.exec(body);
  if (recordedStatic) {
    return { event: 'recorded', kind: 'static', subject: recordedStatic[1], file: recordedStatic[2] };
  }

  const duplicate = DUP_PATTERN.exec(body);
  if (duplicate) {
    return { event: 'duplicate', operationName: duplicate[1], hash12: duplicate[2] };
  }

  const upstreamError = UPSTREAM_ERROR_PATTERN.exec(body);
  if (upstreamError) {
    return { event: 'upstream-error', operationName: upstreamError[1], detail: upstreamError[2] };
  }

  const redacted = REDACTED_PATTERN.exec(body);
  if (redacted) {
    return { event: 'redacted', operationName: redacted[1] };
  }

  const pseudonymised = PSEUDONYMISED_PATTERN.exec(body);
  if (pseudonymised) {
    return {
      event: 'pseudonymised',
      operationName: pseudonymised[1],
      hash12: pseudonymised[2],
      persons: Number(pseudonymised[3]),
    };
  }

  const note = NOTE_PATTERN.exec(body);
  if (note) {
    return { event: 'note', operationName: note[1], note: note[2] };
  }

  if (body === 'WS connection_init ack') {
    return { event: 'ws-ack' };
  }

  const wsSubscribe = WS_SUBSCRIBE_PATTERN.exec(body);
  if (wsSubscribe) {
    return { event: 'ws-subscribe', operationName: wsSubscribe[1] };
  }

  const wsError = WS_ERROR_PATTERN.exec(body);
  if (wsError) {
    return { event: 'ws-error', message: wsError[1] };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Problem reporting
// ---------------------------------------------------------------------------

const RE_RECORD_REMEDY = `re-record with \`${RE_RECORD_COMMAND}\`.`;
const UNKNOWN_ROUTE_REMEDY =
  'add a handler to scripts/lib/screenshot-backend.ts or stop the app calling it in screenshot mode.';

/** What went wrong, and what to do about it. Kept apart so the `×N` count can sit between them. */
type ScreenshotBackendProblem = { description: string; remedy: string };

/**
 * `variables <hash12>`, plus the variables themselves when the line carried
 * them. The hash alone used to be the whole story, which meant reading a CI
 * artifact and then brute-forcing the hash locally to learn what the app had
 * asked for. The variables are also what makes each problem its own map key, so
 * only the FIRST occurrence's are printed and repeats still collapse into `×N`.
 */
function describeMissVariables(hash12: string, variables: string): string {
  return variables.length > 0 ? `variables ${hash12} = ${variables}` : `variables ${hash12}`;
}

function describeProblem(line: ScreenshotBackendLogLine): ScreenshotBackendProblem | null {
  switch (line.event) {
    case 'miss':
      switch (line.kind) {
        case 'graphql': {
          const variables = describeMissVariables(line.hash12, line.variables);
          switch (line.reason) {
            case 'no-fixture':
              return {
                description: `no recorded response for ${line.operationName} (${variables})`,
                remedy: RE_RECORD_REMEDY,
              };
            case 'document-changed':
              return {
                description: `the query text for ${line.operationName} moved since it was recorded (${variables})`,
                remedy: RE_RECORD_REMEDY,
              };
            case 'anonymous-operation':
              return {
                description: `an unnamed GraphQL operation reached the backend (${variables})`,
                remedy: `name the operation, then ${RE_RECORD_REMEDY}`,
              };
            case 'unreadable-fixture':
              return {
                description: `the recorded response for ${line.operationName} could not be read (${variables})`,
                remedy: `the fixture file is missing or malformed; ${RE_RECORD_REMEDY}`,
              };
          }
          break;
        }
        case 'static':
          return { description: `no recorded bytes for the asset ${line.subject}`, remedy: RE_RECORD_REMEDY };
        case 'route':
          return {
            description: `the app called ${line.method} ${line.path}, which the screenshot backend does not serve`,
            remedy: UNKNOWN_ROUTE_REMEDY,
          };
        case 'auth':
          return {
            description: `the app signed in as ${line.email} but the fixtures were recorded for ${line.expectedEmail}`,
            remedy: `point the capture at the recorded account, or ${RE_RECORD_REMEDY}`,
          };
      }
      break;
    case 'upstream-error':
      return {
        description: `upstream refused ${line.operationName} (${line.detail}) so nothing was recorded for it`,
        remedy: `fix the backend or the recording account, then ${RE_RECORD_REMEDY}`,
      };
    default:
      return null;
  }
  return null;
}

/** The log lines that count as a problem in this mode. */
function isProblemLine(line: ScreenshotBackendLogLine, mode: ScreenshotBackendMode): boolean {
  if (mode === 'replay') {
    return line.event === 'miss';
  }
  // Recording is ALLOWED to miss — that is what recording is. Only the two
  // things a recording run cannot fix by itself count against it.
  return line.event === 'upstream-error' || (line.event === 'miss' && (line.kind === 'route' || line.kind === 'auth'));
}

/**
 * Everything wrong with a capture, read off the backend log.
 *
 * Both modes fail SILENTLY in the PNGs otherwise: a replay miss renders an empty
 * list that looks like a legitimately empty account, and a record-mode upstream
 * error leaves a fixture set whose gap only shows up on the NEXT capture.
 *
 * One line per distinct problem, repeats collapsed into a `×N` count, every line
 * ending in what to do about it.
 */
/**
 * The problem a replay reports when the app never made one GraphQL request.
 * Exported because the smoke has to tell it apart from a real miss: an app that
 * died before it reached home made no requests, and that silence is a
 * consequence of the crash, not something wrong with the recorded set.
 */
export const NO_GRAPHQL_HIT_PROBLEM =
  'no HIT graphql lines in the screenshot backend log — the app never reached the replay backend; check that EXPO_PUBLIC_BACKEND_URL reached the Metro bundle.';

export function findScreenshotBackendProblems(logText: string, options: { mode: ScreenshotBackendMode }): string[] {
  const problemCounts = new Map<string, { problem: ScreenshotBackendProblem; count: number }>();
  // Only a GraphQL hit counts as "the app actually exercised a screen's data" —
  // an app that only ever authenticated (HIT auth) never reached a screen at
  // all, and must still fail the check below rather than being credited for it.
  // A `composed=0` answer is not a hit either: like a replay default, it was
  // answered without one recorded id behind it.
  let graphqlHitCount = 0;
  // Per batched operation: how many requests were composed, and how many
  // requested ids the recorded set covered across the whole capture (an
  // exact-key hit replays a recorded batch verbatim, so it counts as covered).
  const batchCoverage = new Map<string, { composedBatches: number; covered: number; firstUncoveredIds: string[] }>();

  for (const rawLine of logText.split('\n')) {
    const line = parseScreenshotBackendLogLine(rawLine);
    if (!line) {
      continue;
    }
    if (line.event === 'hit') {
      if (line.kind !== 'graphql') {
        continue;
      }
      if (line.composed !== 0) {
        graphqlHitCount += 1;
      }
      if (batchedOperationSpec(line.operationName) === null) {
        continue;
      }
      const coverage = batchCoverage.get(line.operationName) ?? {
        composedBatches: 0,
        covered: 0,
        firstUncoveredIds: [],
      };
      if (line.composed === null) {
        coverage.covered += 1;
      } else {
        coverage.composedBatches += 1;
        coverage.covered += line.composed;
        if (coverage.firstUncoveredIds.length === 0) {
          coverage.firstUncoveredIds = [...line.uncoveredIds];
        }
      }
      batchCoverage.set(line.operationName, coverage);
      continue;
    }
    if (!isProblemLine(line, options.mode)) {
      continue;
    }
    const problem = describeProblem(line);
    if (!problem) {
      continue;
    }
    const existing = problemCounts.get(problem.description);
    if (existing) {
      existing.count += 1;
    } else {
      problemCounts.set(problem.description, { problem, count: 1 });
    }
  }

  const problems = [...problemCounts.values()].map(
    ({ problem, count }) => `${problem.description}${count > 1 ? ` ×${count}` : ''} — ${problem.remedy}`,
  );

  if (options.mode === 'replay') {
    // One chunk of uncovered ids beside covered ones is flush timing, and is
    // tolerated (see `findScreenshotBackendNotes`). An operation that never
    // got ONE recorded id across the whole capture is not timing: the app is
    // asking about climbs the set does not know, and for ticks and favourites
    // nothing else fills the row in, so the list would shoot with no send
    // marks and the gate would stay green.
    for (const [operationName, coverage] of batchCoverage) {
      if (coverage.composedBatches === 0 || coverage.covered > 0) {
        continue;
      }
      problems.push(
        `${operationName} was asked for ${coverage.composedBatches} batch(es) and the recorded set covers none of ` +
          `the requested ids (e.g. ${coverage.firstUncoveredIds.join(', ')}) — the app is asking about rows the ` +
          `recording never showed; ${RE_RECORD_REMEDY}`,
      );
    }
  }

  if (options.mode === 'replay' && graphqlHitCount === 0) {
    problems.push(NO_GRAPHQL_HIT_PROBLEM);
  }
  return problems;
}

/**
 * What a capture should MENTION but not fail on.
 *
 * Two things. A batched operation answered with some of its ids uncovered by
 * the recorded set (see the tolerance rule on `collectBatchItems`'s caller in
 * screenshot-backend.ts): uncovered ids are routine — a list mounts rows past
 * the fold, a shuffled pool picks differently — and failing a capture on them
 * would make the gate flap on draw distance, while hiding them would lose the
 * one signal that says a re-record is due. And an operation answered from
 * `REPLAY_DEFAULT_RESPONSES`, so a default never works unseen.
 *
 * One line per operation, counting the batches and the ids. Batches where no
 * requested id was covered are counted apart: they are the ones worth opening
 * the screenshot for.
 */
export function findScreenshotBackendNotes(logText: string): string[] {
  const uncoveredByOperation = new Map<string, { batches: number; ids: number; emptyBatches: number }>();
  const defaultedByOperation = new Map<string, number>();
  for (const rawLine of logText.split('\n')) {
    const line = parseScreenshotBackendLogLine(rawLine);
    if (!line) {
      continue;
    }
    if (line.event === 'default') {
      defaultedByOperation.set(line.operationName, (defaultedByOperation.get(line.operationName) ?? 0) + 1);
      continue;
    }
    if (line.event !== 'hit' || line.kind !== 'graphql' || line.uncoveredCount === 0) {
      continue;
    }
    const seen = uncoveredByOperation.get(line.operationName) ?? { batches: 0, ids: 0, emptyBatches: 0 };
    seen.batches += 1;
    seen.ids += line.uncoveredCount;
    if (line.composed === 0) {
      seen.emptyBatches += 1;
    }
    uncoveredByOperation.set(line.operationName, seen);
  }
  const uncoveredNotes = [...uncoveredByOperation.entries()].map(([operationName, { batches, ids, emptyBatches }]) => {
    const empty = emptyBatches > 0 ? `, ${emptyBatches} of them with no recorded id at all` : '';
    return (
      `${operationName} answered ${batches} batch(es) with ${ids} uncovered id(s)${empty} — rows the recording ` +
      `never asked about; re-record if a visible row shows blank or wrong data.`
    );
  });
  const defaultNotes = [...defaultedByOperation.entries()].map(
    ([operationName, count]) =>
      `${operationName} has no recorded fixture; answered ${count} request(s) with its replay default.`,
  );
  return [...uncoveredNotes, ...defaultNotes];
}
