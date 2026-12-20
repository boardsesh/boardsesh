/// <reference types="node" />

/**
 * The screenshot backend: one local HTTP + WebSocket server that either RECORDS
 * what PROD answered for a capture run, or REPLAYS those recordings so the App
 * Store screenshots are byte-deterministic.
 *
 * Why a proxy rather than a seeded database: the store capture shoots the real
 * app against the real backend contract, so anything that changes what the
 * server sends — a resolver, a rollout, someone else's tick landing in a shared
 * feed — moves the pixels. Recording the exact bodies once and replaying them
 * makes the capture a pure function of the JS bundle.
 *
 * All the keying, manifest shape and log grammar live in the pure sibling
 * module (screenshot-fixtures.ts); this file is the I/O.
 */

import { createHash, randomUUID } from 'node:crypto';
import { bindFixtureAssetUrls } from './screenshot-fixture-assets';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { extname, join, resolve as resolvePath, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { Kind, parse } from 'graphql';
import { SEARCH_CLIMBS_COUNT } from '../../packages/shared/graphql/src/operations/climb-search';
import { createCppWsRecording, type CppWsOperation } from './cpp-ws-recording';
import {
  assertCppNativeJoinResponse,
  assertCppNegativeStaticEntry,
  assertCppNegativeFixtureFiles,
  readCppBackgroundFile,
  resolveCppNativeBackgroundPlan,
  type CppNativeBackgroundPlan,
} from './cpp-native-background-coverage';
import { isCppTarget, readCppPage } from './screenshot-cpp';
import {
  assertCppGradeCountProof,
  bindCppGradeCountProof,
  cppGradeCountKey,
  cppRecordedCountSelector,
  readCppCountFixtures,
  resolveCppGradeCountProof,
} from './cpp-grade-count';
import { formatCppUpstreamDiagnostic } from './cpp-upstream-diagnostics';
import {
  isCampaignPushRegistration,
  isCampaignWallConfirmation,
  isCppWallConfirmation,
  replayCampaignSessionResponse,
} from './screenshot-campaign-session';

import {
  AURORA_HISTORY_CAPABILITY_OPERATIONS,
  FIXTURE_HASH_DISPLAY_LENGTH,
  FIXTURE_SIZE_NOTE_BYTES,
  RE_RECORD_COMMAND,
  SCREENSHOT_FIXTURE_FORMAT_VERSION,
  STATIC_KEY_LENGTH,
  VARIANT_COUNT_NOTE_THRESHOLD,
  batchRequestIds,
  batchScopeKey,
  batchedOperationSpec,
  cappedUncoveredIds,
  canonicalJson,
  collectBatchItems,
  composeBatchedResponse,
  emptyManifest,
  findSensitiveVariableKeys,
  finalizeRecordingFrozenNow,
  fixtureSizeNote,
  formatMissVariables,
  formatScreenshotBackendLine,
  graphqlFixtureKey,
  indexBatchItemsById,
  legacyScreenshotJoinVariables,
  pseudonymiseResponse,
  redactIgnoredVariablePaths,
  replayCompatibleFixtureResponse,
  replayDefaultResponse,
  resolveOperationName,
  sortManifestEntries,
  sortedQueryString,
  staticFixtureKey,
  validateScreenshotFixtureManifest,
  variantCountNote,
  type BatchedOperationSpec,
  type GraphqlFixtureFile,
  type GraphqlManifestEntry,
  type GraphqlMissReason,
  type ScreenshotBackendLogLine,
  type ScreenshotBackendMode,
  type ScreenshotFixtureManifest,
  type StaticManifestEntry,
} from './screenshot-fixtures';

export type ScreenshotBackendServerOptions = {
  mode: ScreenshotBackendMode;
  fixturesDir: string;
  /** The backend to record from. Always null in replay mode — replay makes no outbound request. */
  upstreamUrl: string | null;
  /**
   * The instant the capture pretends it is, echoed in READY. In replay this is
   * exactly what the persisted manifest carries. In record mode it is only the
   * START floor: the app runs on this value for the whole session, but
   * `rewriteManifest` bumps the PERSISTED manifest's `frozenNow` past the
   * newest response actually recorded, so a long recording never ships a
   * fixture that would replay as being in the future — see
   * `finalizeRecordingFrozenNow`.
   */

  frozenNow: string;
  log: (line: string) => void;
  /** Record only: throw away the existing fixture set instead of extending it. */
  fresh?: boolean;
  /**
   * Record only, default TRUE: replace every other climber's name, handle and
   * avatar with a stable stand-in before a response is written
   * (`pseudonymiseResponse`). The public CDN snapshot preserves only the
   * recording account and explicitly approved test-account identities.
   * Set false (`--no-pseudonymise`) only for a deliberate real-data recording
   * that is NOT going to be committed.
   */
  pseudonymise?: boolean;
  /** Which capture flow is being recorded. Stored in the manifest for provenance. */
  flow?: string;
  /** Preparation only: persist this exact real native join after normal owned-session validation. */
  nativeJoinRecording?: CppNativeBackgroundPlan['nativeJoin'];
  /** Record-only bounded download/receipt policy for authorized CPP detail assets. */
  staticRecording?: {
    download: (pathname: string, query: string) => Promise<{ bytes: Buffer; contentType: string }>;
    recorded: (entry: StaticManifestEntry, recordedAt: string) => void;
  };
};

export type ScreenshotBackendStats = {
  mode: ScreenshotBackendMode;
  /** Unique per server instance, so a restart cannot masquerade as continuous replay. */
  processInstanceId: string;
  /** SHA256 of the manifest loaded by this process; null until a recording is persisted. */
  fixtureManifestSHA256: string | null;
  hits: number;
  misses: number;
  recorded: number;
  /** Fixtures refused because they carried a live auth token. Non-zero fails the run. */
  redacted: number;
  fixtures: { graphql: number; static: number };
};

export type ScreenshotBackendServer = {
  /** Resolves with the actual port; callers can select loopback-only binding. */
  listen(port: number, host?: '127.0.0.1' | '0.0.0.0'): Promise<number>;
  close(): Promise<void>;
  stats(): ScreenshotBackendStats;
};

export const MANIFEST_FILENAME = 'manifest.json';
export const DEFAULT_SCREENSHOT_FLOW = 'app-store';

/** The synthetic refresh token replay hands out. Constant, and never a real credential. */
export const REPLAY_REFRESH_TOKEN = 'screenshot-replay-refresh';

/**
 * The synthetic jwt replay hands out is a REAL jwt SHAPE — three base64url
 * segments — because the app decodes its own token to learn who it is
 * (`userIdFromJwt`, packages/mobile/src/lib/jwt-user-id.ts) and a token with
 * anything but three segments reads as "no id". It is not signed and never
 * could be: `alg: none`, a fixed literal where a signature would go, and the
 * recorded `accountUserId` as its subject.
 */
const REPLAY_JWT_HEADER_JSON = '{"alg":"none","typ":"JWT"}';
const REPLAY_JWT_ISSUER = 'screenshot-replay';
const REPLAY_JWT_SIGNATURE = 'screenshot-replay';
/**
 * Comfortably longer than the app's own 24h `isTokenExpiringSoon` threshold
 * (`packages/mobile/src/lib/auth-store.ts`). A replay session used to be
 * stamped with exactly that threshold, which meant every request computed an
 * `expiresAt` that read as "expiring soon" the instant it was checked and put
 * the capture into a refresh loop — the opposite of what the comment here
 * used to claim.
 */
const REPLAY_SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

// These subscriptions only add live updates to screens whose initial state is
// already loaded over HTTP. QueueUpdates and SessionUpdates are deliberately excluded:
// without them a shared-session capture would silently show an empty queue.
const PASSIVE_SCREENSHOT_SUBSCRIPTIONS = new Set([
  'ClimbStatsUpdated',
  'NotificationReceived',
  'AppBugReportChanged',
  'CommentUpdates',
  'OnNewClimbCreated',
  'BoardNowPlaying',
  'BoardQueuePreviewUpdates',
  'BoardConnectionChanged',
  'BoardStatsUpdated',
]);

type SendGraphqlResponse = (serializedResponse: string) => void;

// Hop-by-hop and body-framing headers: forwarding them to `fetch` either throws
// or makes the upstream frame a body we already buffered.
const UNFORWARDABLE_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'accept-encoding',
]);

const CONTENT_TYPE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'application/json': 'json',
  'text/plain': 'txt',
};

/** A ws frame as text. `RawData` is a Buffer, an ArrayBuffer, or a list of Buffers. */
function rawFrameText(frame: RawData): string {
  if (Array.isArray(frame)) {
    return Buffer.concat(frame).toString('utf8');
  }
  if (Buffer.isBuffer(frame)) {
    return frame.toString('utf8');
  }
  return Buffer.from(frame).toString('utf8');
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function base64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

/**
 * The `sub` claim of a jwt, decoded WITHOUT verifying anything.
 *
 * Deliberately a small reimplementation of `userIdFromJwt`
 * (packages/mobile/src/lib/jwt-user-id.ts) rather than an import: a build
 * script must not reach into the mobile app's source graph. The rules it has to
 * agree on are only these two — exactly three dot-separated segments, and a
 * `sub` string in the base64url-encoded middle one.
 */
export function jwtSubject(token: string): string | null {
  const segments = token.split('.');
  if (segments.length !== 3) {
    return null;
  }
  try {
    const payload: unknown = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
    if (typeof payload !== 'object' || payload === null) {
      return null;
    }
    const subject = (payload as { sub?: unknown }).sub;
    return typeof subject === 'string' && subject.length > 0 ? subject : null;
  } catch {
    return null;
  }
}

/** Native keychain sessions can skip /auth on a relaunch. Bind only the
 * upstream's authenticated profile, never an arbitrary public profile or JWT.
 */
function authenticatedRecordingProfile(
  query: string,
  responseBody: unknown,
  token: string | null,
): { id: string; email: string } | null {
  if (!token || typeof responseBody !== 'object' || responseBody === null) {
    return null;
  }
  const response = responseBody as { errors?: unknown; data?: { profile?: { id?: unknown; email?: unknown } } };
  if (response.errors !== undefined && (!Array.isArray(response.errors) || response.errors.length > 0)) {
    return null;
  }
  const profile = response.data?.profile;
  if (
    !profile ||
    typeof profile.id !== 'string' ||
    profile.id !== jwtSubject(token) ||
    typeof profile.email !== 'string' ||
    !profile.email.trim()
  ) {
    return null;
  }
  try {
    const document = parse(query);
    const operation = document.definitions[0];
    if (
      document.definitions.length !== 1 ||
      operation.kind !== Kind.OPERATION_DEFINITION ||
      operation.operation !== 'query' ||
      operation.name?.value !== 'GetProfile' ||
      operation.selectionSet.selections.length !== 1
    ) {
      return null;
    }
    const selection = operation.selectionSet.selections[0];
    if (
      selection.kind !== Kind.FIELD ||
      selection.name.value !== 'profile' ||
      selection.alias ||
      selection.arguments?.length ||
      !['id', 'email'].every((fieldName) =>
        selection.selectionSet?.selections.some(
          (field) =>
            field.kind === Kind.FIELD && field.name.value === fieldName && !field.alias && !field.arguments?.length,
        ),
      )
    ) {
      return null;
    }
    return { id: profile.id, email: profile.email };
  } catch {
    return null;
  }
}

function shortHash(hash: string): string {
  return hash.slice(0, FIXTURE_HASH_DISPLAY_LENGTH);
}

/** Read a manifest off disk. Returns null when there is none; throws when there is a broken one. */
export function readScreenshotFixtureManifest(fixturesDir: string): ScreenshotFixtureManifest | null {
  return readFixtureManifestSnapshot(fixturesDir)?.manifest ?? null;
}

function readFixtureManifestSnapshot(
  fixturesDir: string,
): { manifest: ScreenshotFixtureManifest; sha256: string } | null {
  const manifestPath = join(fixturesDir, MANIFEST_FILENAME);
  if (!existsSync(manifestPath)) {
    return null;
  }
  const manifestBytes = readFileSync(manifestPath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBytes.toString('utf8'));
  } catch (parseError) {
    const detail = parseError instanceof Error ? parseError.message : String(parseError);
    throw new Error(`${manifestPath} is not valid JSON: ${detail}`);
  }
  const validation = validateScreenshotFixtureManifest(parsed);
  if (!validation.ok) {
    throw new Error(`${manifestPath} is not a usable fixture manifest: ${validation.reason}`);
  }
  return { manifest: validation.manifest, sha256: createHash('sha256').update(manifestBytes).digest('hex') };
}

function writeJsonFile(filePath: string, value: unknown): void {
  mkdirSync(join(filePath, '..'), { recursive: true });
  const temporaryPath = `${filePath}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temporaryPath, filePath);
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function forwardableHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(headers)) {
    if (headerValue === undefined) {
      continue;
    }
    if (UNFORWARDABLE_HEADERS.has(name.toLowerCase())) {
      continue;
    }
    forwarded[name] = Array.isArray(headerValue) ? headerValue.join(', ') : headerValue;
  }
  return forwarded;
}

/** Writes an already-serialized JSON string, so a cached body is sent without re-stringifying it. */
function sendRawJson(response: ServerResponse, status: number, jsonText: string): void {
  const encoded = Buffer.from(jsonText, 'utf8');
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': encoded.length });
  response.end(encoded);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  sendRawJson(response, status, JSON.stringify(body));
}

function parseJsonBody(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
}

/** The GraphQL body a replay miss answers with. 200, NEVER a 5xx — see the note in `handleGraphql`. */
function fixtureMissBody(operationName: string, hash12: string): unknown {
  return {
    errors: [
      {
        message: `screenshot fixture miss: ${operationName} ${hash12}`,
        extensions: { code: 'SCREENSHOT_FIXTURE_MISS' },
      },
    ],
  };
}

function assetExtension(contentType: string, pathname: string): string {
  const baseType = contentType.split(';')[0].trim().toLowerCase();
  if (Object.hasOwn(CONTENT_TYPE_EXTENSIONS, baseType)) {
    return CONTENT_TYPE_EXTENSIONS[baseType];
  }
  const fromPath = extname(pathname).replace('.', '');
  return fromPath.length > 0 ? fromPath.toLowerCase() : 'bin';
}

/**
 * On disk a graphql fixture is keyed on `STATIC_KEY_LENGTH` (16) hex
 * characters of the variables hash, matching the static asset key length. Log
 * lines stay at the shorter `FIXTURE_HASH_DISPLAY_LENGTH` (12) — this is the
 * only thing that reads the longer prefix.
 */
function graphqlFixturePath(operationName: string, variablesHash: string): string {
  return `graphql/${operationName}/${variablesHash.slice(0, STATIC_KEY_LENGTH)}.json`;
}

/**
 * True when a fixture's recorded `file`, resolved against the fixtures
 * directory, cannot escape it. `validateScreenshotFixtureManifest` already
 * rejects a `file` shaped like an escape at manifest-load time; this is the
 * belt to that validator's braces, checked again immediately before the bytes
 * are read off disk.
 */
export function isFixtureFileWithinDirectory(fixturesDir: string, file: string): boolean {
  const resolvedFixturesDir = resolvePath(fixturesDir);
  const resolvedFile = resolvePath(fixturesDir, file);
  return resolvedFile === resolvedFixturesDir || resolvedFile.startsWith(`${resolvedFixturesDir}${sep}`);
}

export function createScreenshotBackend(options: ScreenshotBackendServerOptions): ScreenshotBackendServer {
  const processInstanceId = randomUUID();
  const { mode, fixturesDir, frozenNow, log } = options;
  const isRecording = mode === 'record';
  // Defaults ON: a recording that forgets the flag must still be safe to
  // commit. `--no-pseudonymise` is the deliberate opt-out.
  const pseudonymise = options.pseudonymise ?? true;
  const upstreamUrl = isRecording ? (options.upstreamUrl ?? '').replace(/\/+$/, '') : null;
  if (isRecording && !upstreamUrl) {
    throw new Error('record mode needs an --upstream to record from');
  }
  if (!isRecording && options.upstreamUrl) {
    throw new Error('replay mode makes no outbound requests — drop --upstream');
  }

  const recordingScenario =
    isRecording && process.env.BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO
      ? (JSON.parse(process.env.BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO) as unknown)
      : undefined;
  if (recordingScenario !== undefined) {
    const scenarioValidation = validateScreenshotFixtureManifest({
      ...emptyManifest({
        recordedAt: new Date().toISOString(),
        frozenNow,
        upstream: upstreamUrl ?? '',
        accountEmail: '',
        accountUserId: '',
        flow: options.flow ?? DEFAULT_SCREENSHOT_FLOW,
      }),
      capture: recordingScenario,
    });
    if (!scenarioValidation.ok) {
      throw new Error(`Invalid recording capture scenario: ${scenarioValidation.reason}`);
    }
  }

  const emit = (line: ScreenshotBackendLogLine): void => log(formatScreenshotBackendLine(line));

  if (isRecording && options.fresh) {
    // Bounded on purpose: only the two subtrees this server owns plus its
    // manifest, never the directory the caller pointed at.
    rmSync(join(fixturesDir, 'graphql'), { recursive: true, force: true });
    rmSync(join(fixturesDir, 'static'), { recursive: true, force: true });
    rmSync(join(fixturesDir, MANIFEST_FILENAME), { force: true });
  }

  const manifestSnapshot = readFixtureManifestSnapshot(fixturesDir);
  const loadedManifest = manifestSnapshot?.manifest ?? null;
  let fixtureManifestSHA256 = manifestSnapshot?.sha256 ?? null;
  if (!isRecording && !loadedManifest) {
    throw new Error(`replay needs a recorded fixture set — no ${MANIFEST_FILENAME} under ${fixturesDir}`);
  }
  const manifest =
    loadedManifest ??
    emptyManifest({
      recordedAt: new Date().toISOString(),
      frozenNow,
      upstream: upstreamUrl ?? '',
      accountEmail: '',
      accountUserId: '',
      flow: options.flow ?? DEFAULT_SCREENSHOT_FLOW,
    });
  if (isRecording) {
    manifest.recordedAt = new Date().toISOString();
    manifest.frozenNow = frozenNow;
    manifest.upstream = upstreamUrl ?? '';
    manifest.flow = options.flow ?? manifest.flow;
    if (recordingScenario !== undefined) {
      manifest.capture = recordingScenario as ScreenshotFixtureManifest['capture'];
    }
  }

  // (operationName, variablesHash) -> entry. The variables pick the fixture; the
  // recorded documentHash then says whether the app's query still matches.
  const graphqlIndex = new Map<string, GraphqlManifestEntry>();
  for (const entry of manifest.graphql) {
    graphqlIndex.set(`${entry.operationName}\n${entry.variablesHash}`, entry);
  }
  const staticIndex = new Map<string, StaticManifestEntry>();
  for (const entry of manifest.static) {
    staticIndex.set(entry.query ? `${entry.path}?${entry.query}` : entry.path, entry);
  }
  assertCppNegativeFixtureFiles(manifest, (file) => readCppBackgroundFile(fixturesDir, file));
  const nativeBackgroundPlan =
    options.nativeJoinRecording || manifest.static.some((entry) => entry.response)
      ? resolveCppNativeBackgroundPlan(
          manifest,
          manifest.graphql.map(
            (entry) =>
              JSON.parse(readCppBackgroundFile(fixturesDir, entry.file).toString('utf8')) as GraphqlFixtureFile,
          ),
        )
      : null;
  if (
    options.nativeJoinRecording &&
    (!isRecording ||
      !nativeBackgroundPlan ||
      JSON.stringify(options.nativeJoinRecording) !== JSON.stringify(nativeBackgroundPlan.nativeJoin))
  ) {
    throw new Error('CPP native join recording is outside the exact verified preparation scope');
  }
  const nativeBackgroundSources =
    nativeBackgroundPlan?.sourceFiles.map((file) => ({
      file,
      sha256: sha256Hex(readCppBackgroundFile(fixturesDir, file).toString('utf8')),
    })) ?? [];
  for (const entry of manifest.static) {
    if (entry.response) {
      assertCppNegativeStaticEntry(
        entry,
        readCppBackgroundFile(fixturesDir, entry.file),
        nativeBackgroundPlan,
        nativeBackgroundSources,
        manifest.frozenNow,
      );
    }
  }

  const variantCounts = new Map<string, number>();
  for (const entry of manifest.graphql) {
    variantCounts.set(entry.operationName, (variantCounts.get(entry.operationName) ?? 0) + 1);
  }

  /**
   * Live tokens seen on a proxied auth response, kept IN MEMORY ONLY. Every
   * fixture is checked against these before it is written: a screenshot fixture
   * set is committed to the repo, and one leaked jwt would be a credential in
   * git history.
   */
  const sensitiveTokens = new Set<string>();
  // This only rejects mixed sessions. An unverified bearer subject never
  // establishes manifest identity; the upstream auth/profile must do that.
  let observedRecordingSubject = manifest.accountUserId || null;
  const acceptRecordingSubject = (subject: string | null): boolean => {
    if (!subject) {
      return true;
    }
    if (observedRecordingSubject && observedRecordingSubject !== subject) {
      return false;
    }
    observedRecordingSubject = subject;
    return true;
  };

  let hits = 0;
  let misses = 0;
  let recorded = 0;
  let redacted = 0;

  /**
   * `recordedAt` of every fixture written THIS session (record mode only). A
   * capture can run 20+ minutes, so the instant minted at startup (`frozenNow`
   * above) can end up earlier than a response recorded near the end —
   * `rewriteManifest` uses this list to keep the persisted `frozenNow` from
   * ever landing before something it is supposed to be "now" relative to.
   */
  const recordedAtInstants: string[] = [];

  /**
   * Replay only: `entry.file` -> its response, already serialized. A hot
   * fixture (e.g. SearchClimbs, requested on every keystroke) is read and
   * JSON.parsed once per process, not once per request. Nothing ever
   * invalidates it — replay makes no writes, so the file behind an entry
   * cannot change out from under the cache during a run.
   */
  const replayResponseCache = new Map<string, string>();

  const rewriteManifest = (): void => {
    // Record only (the only mode that ever calls this): keep the persisted
    // frozenNow trailing the newest response this session has written so far —
    // see finalizeRecordingFrozenNow. The app itself keeps running on the
    // start instant for the rest of this recording; only the FILE (which
    // replay reads) carries the finalized value.
    if (isRecording) {
      manifest.frozenNow = finalizeRecordingFrozenNow(frozenNow, recordedAtInstants);
      // `recordedAt` describes the SET, so it tracks the newest fixture in it
      // rather than the instant the recorder booted — a capture runs long
      // enough that a start stamp reads as older than most of what it names.
      for (const instant of recordedAtInstants) {
        if (Date.parse(instant) > Date.parse(manifest.recordedAt)) {
          manifest.recordedAt = instant;
        }
      }
    }
    writeJsonFile(join(fixturesDir, MANIFEST_FILENAME), sortManifestEntries(manifest));
    fixtureManifestSHA256 = createHash('sha256')
      .update(readFileSync(join(fixturesDir, MANIFEST_FILENAME)))
      .digest('hex');
  };

  const carriesSensitiveToken = (serialized: string): boolean => {
    for (const token of sensitiveTokens) {
      // Short values would false-positive against ordinary content; a real jwt
      // or refresh token is far longer than this.
      if (token.length >= 8 && serialized.includes(token)) {
        return true;
      }
    }
    return false;
  };

  // -------------------------------------------------------------------------
  // POST /graphql
  // -------------------------------------------------------------------------

  const recordGraphql = async (
    request: IncomingMessage,
    response: ServerResponse,
    rawBody: Buffer,
    parsedBody: Record<string, unknown>,
  ): Promise<void> => {
    const authorization = request.headers.authorization;
    const bearerToken =
      typeof authorization === 'string' ? (/^Bearer\s+(\S+)$/i.exec(authorization)?.[1] ?? null) : null;
    if (bearerToken) {
      sensitiveTokens.add(bearerToken);
      const payload = bearerToken.split('.')[1];
      if (payload) {
        sensitiveTokens.add(payload);
      }
    }
    const bearerSubject = bearerToken ? jwtSubject(bearerToken) : null;
    if (
      !acceptRecordingSubject(bearerSubject) ||
      (manifest.accountUserId && bearerSubject && manifest.accountUserId !== bearerSubject)
    ) {
      emit({
        event: 'upstream-error',
        operationName: resolveOperationName(parsedBody) ?? 'anonymous',
        detail: 'recording-account-mismatch',
      });
      sendJson(response, 200, { errors: [{ message: 'Screenshot recording is bound to a different account' }] });
      return;
    }
    const diagnosticKey =
      manifest.flow === 'app-store-cpp'
        ? graphqlFixtureKey(
            {
              operationName: resolveOperationName(parsedBody) ?? 'anonymous',
              query: typeof parsedBody.query === 'string' ? parsedBody.query : '',
              variables: parsedBody.variables,
            },
            sha256Hex,
          )
        : null;
    const startedAt = Date.now();
    const diagnose = (
      phase: 'fetch-error' | 'body-error' | 'client-closed' | 'response',
      status?: number,
      error?: unknown,
    ): void => {
      if (diagnosticKey) {
        log(formatCppUpstreamDiagnostic({ ...diagnosticKey, phase, elapsedMs: Date.now() - startedAt, status, error }));
      }
    };
    const clientClosed = (): void => {
      if (!response.writableFinished) {
        diagnose('client-closed');
      }
    };
    if (diagnosticKey) {
      response.on('close', clientClosed);
    }
    try {
      let upstreamResponse: Response;
      try {
        upstreamResponse = await fetch(`${upstreamUrl}/graphql`, {
          method: 'POST',
          headers: { ...forwardableHeaders(request.headers), 'content-type': 'application/json' },
          // Sent as text, not the Buffer: fetch's DOM BodyInit excludes Buffer.
          body: rawBody.toString('utf8'),
        });
      } catch (error: unknown) {
        diagnose('fetch-error', undefined, error);
        throw error;
      }
      let responseText: string;
      try {
        responseText = await upstreamResponse.text();
      } catch (error: unknown) {
        diagnose('body-error', upstreamResponse.status, error);
        throw error;
      }
      diagnose('response', upstreamResponse.status);
      const contentType = upstreamResponse.headers.get('content-type') ?? 'application/json; charset=utf-8';
      response.writeHead(upstreamResponse.status, {
        'content-type': contentType,
        'content-length': Buffer.byteLength(responseText),
      });
      response.end(responseText);
      persistRecordedResponse(parsedBody, responseText, upstreamResponse.status, bearerToken);
    } finally {
      if (diagnosticKey) {
        response.off('close', clientClosed);
      }
    }
  };

  /** HTTP and CPP WS share every credential, identity, privacy and provenance guard. */
  let cppGradeCountFailed = false;
  const persistRecordedResponse = (
    parsedBody: Record<string, unknown>,
    responseText: string,
    status: number,
    bearerToken: string | null,
    verifiedSubject?: string,
  ): void => {
    const bearerSubject = verifiedSubject ?? (bearerToken ? jwtSubject(bearerToken) : null);
    const operationName = resolveOperationName(parsedBody);
    const loggedName = operationName ?? 'anonymous';
    // Another request may have established the recording identity while this
    // upstream request was in flight. Recheck before persisting any response.
    if (
      !acceptRecordingSubject(bearerSubject) ||
      (manifest.accountUserId && bearerSubject && manifest.accountUserId !== bearerSubject)
    ) {
      emit({ event: 'upstream-error', operationName: loggedName, detail: 'recording-account-mismatch' });
      return;
    }
    const responseBody: unknown = ((): unknown => {
      try {
        return JSON.parse(responseText);
      } catch {
        return null;
      }
    })();

    const hasInternalServerError =
      typeof responseBody === 'object' &&
      responseBody !== null &&
      Array.isArray((responseBody as { errors?: unknown }).errors) &&
      (responseBody as { errors: unknown[] }).errors.some(
        (graphqlError) =>
          typeof graphqlError === 'object' &&
          graphqlError !== null &&
          (graphqlError as { extensions?: { code?: unknown } }).extensions?.code === 'INTERNAL_SERVER_ERROR',
      );
    const hasData = typeof responseBody === 'object' && responseBody !== null && Object.hasOwn(responseBody, 'data');

    if (status !== 200 || !hasData || hasInternalServerError) {
      emit({
        event: 'upstream-error',
        operationName: loggedName,
        detail: hasInternalServerError ? 'code=INTERNAL_SERVER_ERROR' : `status=${status}`,
      });
      return;
    }
    if (!operationName) {
      // Nothing to file it under, and a nameless document cannot be looked up on
      // replay either. Report it as an upstream-shaped problem so it surfaces.
      emit({ event: 'upstream-error', operationName: loggedName, detail: 'status=200' });
      return;
    }

    const query = typeof parsedBody.query === 'string' ? parsedBody.query : '';
    const profileIdentity = authenticatedRecordingProfile(query, responseBody, bearerToken);
    if (profileIdentity) {
      if (manifest.accountUserId && manifest.accountUserId !== profileIdentity.id) {
        emit({ event: 'upstream-error', operationName: loggedName, detail: 'recording-account-mismatch' });
        return;
      }
      if (manifest.accountUserId !== profileIdentity.id || manifest.accountEmail !== profileIdentity.email) {
        manifest.accountUserId = profileIdentity.id;
        manifest.accountEmail = profileIdentity.email;
        rewriteManifest();
      }
    }
    const key = graphqlFixtureKey({ operationName, query, variables: parsedBody.variables }, sha256Hex);
    const indexKey = `${key.operationName}\n${key.variablesHash}`;
    let exactCppGradeCount = false;
    const incomingCountInput = (
      parsedBody.variables as { input?: { minGrade?: unknown; maxGrade?: unknown } } | undefined
    )?.input;
    const selectedGradeRange = manifest.capture?.cpp?.scenes.search?.gradeFilter;
    if (
      key.operationName === 'SearchClimbsCount' &&
      manifest.flow === 'app-store-cpp' &&
      selectedGradeRange &&
      incomingCountInput?.minGrade === selectedGradeRange.minGradeId &&
      incomingCountInput?.maxGrade === selectedGradeRange.maxGradeId
    ) {
      try {
        const countFixtures = readCppCountFixtures(fixturesDir, manifest);
        const expected = cppGradeCountKey(manifest, countFixtures);
        exactCppGradeCount = expected.variablesHash === key.variablesHash;
        if (exactCppGradeCount) {
          const candidate: GraphqlFixtureFile = {
            formatVersion: SCREENSHOT_FIXTURE_FORMAT_VERSION,
            ...key,
            query,
            variables: parsedBody.variables ?? {},
            response: responseBody,
            status,
            recordedAt: new Date().toISOString(),
            upstream: upstreamUrl!,
          };
          const prospective = {
            ...manifest,
            graphql: [
              ...manifest.graphql.filter(
                (entry) => entry.operationName !== key.operationName || entry.variablesHash !== key.variablesHash,
              ),
              { ...key, file: graphqlFixturePath(key.operationName, key.variablesHash) },
            ],
          };
          const proof = resolveCppGradeCountProof(prospective, [
            ...countFixtures.filter(
              (fixture) => fixture.variablesHash !== key.variablesHash || fixture.operationName !== key.operationName,
            ),
            candidate,
          ]);
          if (
            graphqlIndex.has(indexKey) &&
            resolveCppGradeCountProof(manifest, countFixtures).totalCount !== proof.totalCount
          ) {
            throw new Error('changed exact count');
          }
        }
      } catch {
        cppGradeCountFailed = true;
        emit({
          event: 'upstream-error',
          operationName: key.operationName,
          detail: 'cpp-exact-grade-count-provenance-or-count-changed',
        });
        return;
      }
    }
    if (graphqlIndex.has(indexKey)) {
      // FIRST WINS. A capture calls the same query many times; re-recording on
      // every call would make the fixture set depend on scroll timing.
      emit({ event: 'duplicate', operationName: key.operationName, hash12: shortHash(key.variablesHash) });
      return;
    }

    // Other climbers' names, handles and avatars never reach disk. This capture
    // walks public feeds (Discover, the "Everyone" session feed, recent beta),
    // so every person outside the recording account and the manifest's approved
    // test accounts is replaced by a stable stand-in BEFORE the fixture is built.
    //
    // `accountUserId` is empty only until the app authenticates, which it does
    // before it asks for any screen's data. Falling back to `null` there is the
    // safe direction: it pseudonymises everyone, including us, rather than
    // leaking a stranger.
    let persistedResponse: unknown = responseBody;
    if (pseudonymise) {
      const result = pseudonymiseResponse(responseBody, {
        ownUserId: manifest.accountUserId || null,
        approvedTestUserIds: manifest.approvedTestUserIds,
      });
      persistedResponse = result.response;
      if (result.persons > 0) {
        emit({
          event: 'pseudonymised',
          operationName: key.operationName,
          hash12: shortHash(key.variablesHash),
          persons: result.persons,
        });
      }
    }

    const fixture: GraphqlFixtureFile = {
      formatVersion: SCREENSHOT_FIXTURE_FORMAT_VERSION,
      operationName: key.operationName,
      documentHash: key.documentHash,
      variablesHash: key.variablesHash,
      query,
      // Ignored paths are hashed out of the key above AND redacted here: the
      // Live Activity's push token is a per-run APNs value the key already
      // ignores, so persisting it would put a client credential in the repo for
      // nothing — while dropping the variable outright would hide what the app
      // actually sends.
      variables: redactIgnoredVariablePaths(key.operationName, parsedBody.variables ?? {}),
      response: persistedResponse,
      status: status,
      recordedAt: new Date().toISOString(),
      upstream: upstreamUrl ?? '',
    };
    // A board-login mutation carries the climber's Aurora password as an
    // ordinary GraphQL variable, not a header — `carriesSensitiveToken` below
    // only ever sees a header-derived jwt/refresh token, so this is the check
    // that actually catches it before the fixture reaches disk. Run on the
    // REDACTED variables, so an ignored path that was already replaced no
    // longer refuses the fixture but every other secret-shaped key still does.
    const sensitiveVariableKeys = findSensitiveVariableKeys(fixture.variables);
    if (sensitiveVariableKeys.length > 0) {
      redacted += 1;
      emit({ event: 'redacted', operationName: key.operationName });
      return;
    }

    const serialized = JSON.stringify(fixture);
    if (carriesSensitiveToken(serialized)) {
      redacted += 1;
      emit({ event: 'redacted', operationName: key.operationName });
      return;
    }
    // The bytes actually written (writeJsonFile pretty-prints with a 2-space
    // indent), not the compact string above — a fixture can clear the compact
    // length and still land over budget once it hits disk.
    const writtenBytes = Buffer.byteLength(JSON.stringify(fixture, null, 2));
    if (writtenBytes > FIXTURE_SIZE_NOTE_BYTES) {
      emit({ event: 'note', operationName: key.operationName, note: fixtureSizeNote(writtenBytes) });
    }

    const relativeFile = graphqlFixturePath(key.operationName, key.variablesHash);
    writeJsonFile(join(fixturesDir, relativeFile), fixture);
    const entry: GraphqlManifestEntry = {
      operationName: key.operationName,
      documentHash: key.documentHash,
      variablesHash: key.variablesHash,
      file: relativeFile,
    };
    manifest.graphql.push(entry);
    graphqlIndex.set(indexKey, entry);
    if (exactCppGradeCount) {
      manifest.capture = bindCppGradeCountProof(manifest, readCppCountFixtures(fixturesDir, manifest)).capture;
    }
    recordedAtInstants.push(fixture.recordedAt);
    recorded += 1;
    emit({
      event: 'recorded',
      kind: 'graphql',
      operationName: key.operationName,
      hash12: shortHash(key.variablesHash),
      file: relativeFile,
    });

    const variantCount = (variantCounts.get(key.operationName) ?? 0) + 1;
    variantCounts.set(key.operationName, variantCount);
    if (variantCount > VARIANT_COUNT_NOTE_THRESHOLD) {
      emit({ event: 'note', operationName: key.operationName, note: variantCountNote(variantCount) });
    }
    rewriteManifest();
  };

  const cppRecording =
    isRecording && options.flow === 'app-store-cpp' && manifest.capture?.cpp
      ? createCppWsRecording({
          upstreamUrl: upstreamUrl!,
          log,
          scope: () => {
            const coverage = manifest.capture?.cpp;
            if (
              !coverage ||
              !isCppTarget(coverage.target) ||
              !manifest.accountUserId ||
              !manifest.capture?.sharedSessionId ||
              coverage.scenes.queue?.sessionId !== manifest.capture.sharedSessionId
            ) {
              return null;
            }
            const primary = readCppPage(coverage.target).primaryBoard;
            const boardUuid = coverage.boardIds?.[primary.id] ?? coverage.scenes.search?.boardId;
            if (!boardUuid || coverage.scenes.queue.boardId !== boardUuid) {
              return null;
            }
            return {
              accountUserId: manifest.accountUserId,
              sessionId: manifest.capture.sharedSessionId,
              boardUuid,
              primary,
            };
          },
          authorizeToken: (token) => {
            sensitiveTokens.add(token);
            const payload = token.split('.')[1];
            if (payload) {
              sensitiveTokens.add(payload);
            }
            const subject = jwtSubject(token);
            return Boolean(subject && acceptRecordingSubject(subject) && manifest.accountUserId === subject);
          },
          persist: (operation, body, subject) =>
            persistRecordedResponse(
              operation as unknown as Record<string, unknown>,
              JSON.stringify(body),
              200,
              null,
              subject,
            ),
        })
      : null;

  /**
   * One batch scope's recorded fixtures, decomposed: every id the recording
   * ever asked for under these non-id variables, mapped to the items recorded
   * for it, plus one recorded body to reshape a composed answer into.
   */
  type BatchedScopeIndex = { itemsById: Map<string, unknown[]>; templateResponse: unknown };

  /**
   * Replay only: `operationName` -> (`documentHash + non-id variables`) -> that
   * scope's decomposed fixtures. Built lazily, once per operation, on the first
   * request of a batched operation that misses its exact key — a set with no
   * batched traffic never reads a fixture twice, and one with it pays the read
   * once instead of per request.
   */
  const batchedIndexes = new Map<string, Map<string, BatchedScopeIndex>>();

  // Count queries do not consume pagination in count-climbs.ts. Keep the exact
  // recorded lookup first, then reuse a genuine count only when every other
  // variable and the query document still match. Never rewrite recording keys.
  const countPaginationIndexes = new Map<string, Map<string, { entry: GraphqlManifestEntry; count: number } | null>>();
  const countDocumentHash = graphqlFixtureKey(
    { operationName: 'SearchClimbsCount', query: SEARCH_CLIMBS_COUNT },
    sha256Hex,
  ).documentHash;
  const countVariablesScope = (variables: unknown): string | null => {
    if (typeof variables !== 'object' || variables === null || Array.isArray(variables)) {
      return null;
    }
    const input = (variables as Record<string, unknown>).input;
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return null;
    }
    return canonicalJson({
      ...variables,
      input: Object.fromEntries(Object.entries(input).filter(([name]) => name !== 'page' && name !== 'pageSize')),
    });
  };
  const countEntryWithoutPagination = (documentHash: string, variables: unknown): GraphqlManifestEntry | null => {
    if (documentHash !== countDocumentHash) {
      return null;
    }
    const requestedScope = countVariablesScope(variables);
    if (requestedScope === null) {
      return null;
    }
    let scopes = countPaginationIndexes.get(documentHash);
    if (!scopes) {
      scopes = new Map();
      for (const entry of manifest.graphql) {
        if (entry.operationName !== 'SearchClimbsCount' || entry.documentHash !== documentHash) {
          continue;
        }
        if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
          throw new Error('Invalid count fixture path');
        }
        const fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8')) as GraphqlFixtureFile;
        const scope = countVariablesScope(fixture.variables);
        if (scope === null) {
          continue;
        }
        const fixtureKey = graphqlFixtureKey(fixture, sha256Hex);
        const response = fixture.response as {
          errors?: unknown;
          data?: { searchClimbs?: { totalCount?: unknown } };
        } | null;
        const count = response?.data?.searchClimbs?.totalCount;
        if (
          fixture.operationName !== entry.operationName ||
          fixture.documentHash !== documentHash ||
          fixtureKey.documentHash !== documentHash ||
          fixture.variablesHash !== entry.variablesHash ||
          fixtureKey.variablesHash !== entry.variablesHash ||
          fixture.status !== 200 ||
          response?.errors !== undefined ||
          typeof count !== 'number' ||
          !Number.isSafeInteger(count) ||
          count < 0
        ) {
          scopes.set(scope, null);
          continue;
        }
        const previous = scopes.get(scope);
        if (previous === null || (previous && previous.count !== count)) {
          scopes.set(scope, null);
        } else if (!previous) {
          scopes.set(scope, { entry, count });
        }
      }
      countPaginationIndexes.set(documentHash, scopes);
    }
    return scopes.get(requestedScope)?.entry ?? null;
  };

  const batchedIndexFor = (operationName: string, spec: BatchedOperationSpec): Map<string, BatchedScopeIndex> => {
    const cached = batchedIndexes.get(operationName);
    if (cached) {
      return cached;
    }
    const scopes = new Map<string, BatchedScopeIndex>();
    for (const entry of manifest.graphql) {
      if (entry.operationName !== operationName) {
        continue;
      }
      if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
        continue;
      }
      let fixture: GraphqlFixtureFile;
      try {
        fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8')) as GraphqlFixtureFile;
      } catch {
        // The startup check already refuses to serve a set with an unreadable
        // fixture, so this only happens to a file that went missing mid-run —
        // reported by the request that asks for it directly.
        continue;
      }
      const recordedIds = batchRequestIds(spec, fixture.variables);
      if (!recordedIds) {
        continue;
      }
      const itemsById = indexBatchItemsById(spec, recordedIds, fixture.response);
      if (!itemsById) {
        continue;
      }
      // The document hash is part of the scope: a fixture recorded against an
      // older selection set must not compose an answer to today's query.
      const scopeKey = `${entry.documentHash}\n${batchScopeKey(operationName, spec, fixture.variables)}`;
      const scope = scopes.get(scopeKey);
      if (!scope) {
        scopes.set(scopeKey, { itemsById, templateResponse: fixture.response });
        continue;
      }
      // FIRST RECORDING WINS per id, matching the recorder's own duplicate
      // rule, so which fixture answers an id does not depend on manifest order
      // changing under a re-record.
      for (const [id, items] of itemsById) {
        if (!scope.itemsById.has(id)) {
          scope.itemsById.set(id, items);
        }
      }
    }
    batchedIndexes.set(operationName, scopes);
    return scopes;
  };

  /**
   * Answer a batched operation by MEMBERSHIP when its exact id list was never
   * recorded: the items for the ids it asked for, in request order, inside a
   * recorded response's own envelope.
   *
   * UNCOVERED IDS ARE TOLERATED, and that is the load-bearing decision here.
   * The read coordinator eventually asks for stats for every row that mounts,
   * so every row VISIBLE during the recording had its id in some recorded
   * batch. A replay shows the same viewport over the same data, so an id the
   * recorded set does not know can only come from a row the recording never
   * mounted — one drawn past the fold, or picked by something the capture does
   * not pin (the workout generator shuffles its grade pool, so run 34259455408
   * asked for a different set on every attempt). Such a row is not in the
   * frame, and even if it were, `useEffectiveClimbStats` falls back to the
   * search payload's own counts when there is no canonical row, so it renders
   * the same numbers the list already showed. Answering with items for the
   * covered ids and nothing for the rest is a shape the real server produces
   * too — a climb with no stats simply has no row.
   *
   * A batch where NOT ONE id was covered is answered the same way, with an
   * empty list. It used to miss, on the theory that only a screen the
   * recording never reached could produce one. Run 37258958437 showed
   * otherwise: the same twenty Grasshopper ids were asked for on all three
   * attempts, two of them covered, and the attempt where the read coordinator
   * happened to split the eighteen uncovered ids into a chunk of their own
   * failed the capture. Whether a chunk holds a covered id is flush timing, so
   * it cannot be what decides a miss. The hit line carries `composed=0`, and
   * the capture's note counts those batches apart.
   *
   * What still misses is a SCOPE nothing was recorded under — another board,
   * another entity type, an older document — which falls through to
   * `no-fixture` below.
   *
   * Returns true when it answered, false when this request is not composable
   * at all and belongs on the ordinary miss path.
   */
  const replayComposedBatch = (
    sendResponse: SendGraphqlResponse,
    operationName: string,
    documentHash: string,
    hash12: string,
    variables: unknown,
  ): boolean => {
    const spec = batchedOperationSpec(operationName);
    if (!spec) {
      return false;
    }
    const requestedIds = batchRequestIds(spec, variables);
    if (!requestedIds) {
      return false;
    }
    const scopeKey = `${documentHash}\n${batchScopeKey(operationName, spec, variables)}`;
    const scope = batchedIndexFor(operationName, spec).get(scopeKey);
    // Nothing was recorded under these non-id variables (another board, another
    // entity type). That is an ordinary "nobody recorded this", not a partial
    // batch — composing across scopes would answer with the wrong board's rows.
    if (!scope) {
      return false;
    }

    const { items, unrecordedIds, answeredIds } = collectBatchItems(scope.itemsById, requestedIds);
    const composed = composeBatchedResponse(spec, scope.templateResponse, items);
    if (!composed.ok) {
      return false;
    }
    // An answer with no recorded id behind it is not a hit; the capture's
    // problem scanner applies the same rule to the log.
    if (answeredIds.length > 0) {
      hits += 1;
    }
    emit({
      event: 'hit',
      kind: 'graphql',
      operationName,
      hash12,
      composed: answeredIds.length,
      uncoveredCount: unrecordedIds.length,
      uncoveredIds: cappedUncoveredIds(unrecordedIds),
    });
    sendResponse(JSON.stringify(composed.response));
    return true;
  };

  const replayGraphql = (sendResponse: SendGraphqlResponse, parsedBody: Record<string, unknown>): void => {
    const operationName = resolveOperationName(parsedBody);
    const query = typeof parsedBody.query === 'string' ? parsedBody.query : '';
    const key = graphqlFixtureKey(
      { operationName: operationName ?? '', query, variables: parsedBody.variables },
      sha256Hex,
    );
    const hash12 = shortHash(key.variablesHash);
    const loggedVariables = formatMissVariables(operationName ?? '', parsedBody.variables);

    /** Every miss carries GraphQL `errors`; HTTP sends 200 — see `handleGraphql`. */
    const missGraphql = (loggedName: string, reason: GraphqlMissReason): void => {
      misses += 1;
      emit({
        event: 'miss',
        kind: 'graphql',
        operationName: loggedName,
        hash12,
        reason,
        variables: loggedVariables,
      });
      sendResponse(JSON.stringify(fixtureMissBody(loggedName, hash12)));
    };

    if (!operationName) {
      missGraphql('anonymous', 'anonymous-operation');
      return;
    }

    if (manifest.flow === 'app-store-campaign' && isCampaignPushRegistration(query)) {
      emit({ event: 'default', operationName, hash12 });
      sendResponse(
        JSON.stringify({ errors: [{ message: 'APNs registration is disabled in local screenshot replay' }] }),
      );
      return;
    }
    if (['app-store-campaign', 'app-store-cpp'].includes(manifest.flow) && operationName === 'ConfirmClimbOnWall') {
      try {
        const fixtureOperations =
          manifest.flow === 'app-store-cpp'
            ? ['GetMyBoards', 'SearchClimbs', 'JoinSession', 'QueueUpdates']
            : ['JoinSession', 'QueueUpdates'];
        const recordedFixtures = manifest.graphql
          .filter((item) => fixtureOperations.includes(item.operationName))
          .map((item) => {
            if (!isFixtureFileWithinDirectory(fixturesDir, item.file)) {
              throw new Error('Invalid fixture path');
            }
            return JSON.parse(readFileSync(join(fixturesDir, item.file), 'utf8')) as GraphqlFixtureFile;
          });
        const crewFixtures = recordedFixtures.filter(
          (fixture) =>
            fixture.variables &&
            typeof fixture.variables === 'object' &&
            (fixture.variables as Record<string, unknown>).sessionId === manifest.capture?.sharedSessionId,
        );
        const queue = crewFixtures.find((fixture) => fixture.operationName === 'QueueUpdates');
        const recognizedConfirmation =
          manifest.flow === 'app-store-cpp'
            ? isCppWallConfirmation(query, parsedBody.variables, manifest, recordedFixtures)
            : queue &&
              crewFixtures.some((fixture) => isCampaignWallConfirmation(query, parsedBody.variables, queue, fixture));
        if (recognizedConfirmation) {
          emit({ event: 'default', operationName, hash12 });
          sendResponse(
            JSON.stringify({
              errors: [{ message: 'Physical wall confirmation is disabled in local screenshot replay' }],
            }),
          );
          return;
        }
        if (manifest.flow === 'app-store-cpp') {
          missGraphql(operationName, 'no-fixture');
          return;
        }
      } catch {
        missGraphql(operationName, 'unreadable-fixture');
        return;
      }
    }
    let entry = graphqlIndex.get(`${operationName}\n${key.variablesHash}`);
    if (!entry && operationName === 'JoinSession') {
      const recordedVariables = legacyScreenshotJoinVariables(parsedBody.variables);
      if (recordedVariables) {
        const legacyKey = graphqlFixtureKey({ operationName, query, variables: recordedVariables }, sha256Hex);
        const legacyEntry = graphqlIndex.get(`${operationName}\n${legacyKey.variablesHash}`);
        if (legacyEntry && isFixtureFileWithinDirectory(fixturesDir, legacyEntry.file)) {
          try {
            const fixture = JSON.parse(readFileSync(join(fixturesDir, legacyEntry.file), 'utf8')) as GraphqlFixtureFile;
            if (!fixture.query.includes('expectedBoardPath') && replayCompatibleFixtureResponse(query, fixture)) {
              entry = legacyEntry;
            }
          } catch {
            missGraphql(operationName, 'unreadable-fixture');
            return;
          }
        }
      }
    }
    if (!entry && AURORA_HISTORY_CAPABILITY_OPERATIONS.has(operationName)) {
      const variables = parsedBody.variables;
      if (
        variables &&
        typeof variables === 'object' &&
        !Array.isArray(variables) &&
        (variables as Record<string, unknown>).includeAurora === true
      ) {
        const legacyVariables = Object.fromEntries(
          Object.entries(variables).filter(([name]) => name !== 'includeAurora'),
        );
        const legacyKey = graphqlFixtureKey({ operationName, query, variables: legacyVariables }, sha256Hex);
        const legacyEntry = graphqlIndex.get(`${operationName}\n${legacyKey.variablesHash}`);
        if (legacyEntry && isFixtureFileWithinDirectory(fixturesDir, legacyEntry.file)) {
          try {
            const fixture = JSON.parse(readFileSync(join(fixturesDir, legacyEntry.file), 'utf8')) as GraphqlFixtureFile;
            // Only replay the exact additive opt-in over the unchanged recorded
            // snapshot. Recording keys/hashes and real board UUIDs stay intact.
            if (!fixture.query.includes('includeAurora') && replayCompatibleFixtureResponse(query, fixture)) {
              entry = legacyEntry;
            }
          } catch {
            missGraphql(operationName, 'unreadable-fixture');
            return;
          }
        }
      }
    }
    if (!entry && operationName === 'SearchClimbsCount') {
      try {
        entry = countEntryWithoutPagination(key.documentHash, parsedBody.variables) ?? undefined;
      } catch {
        missGraphql(operationName, 'unreadable-fixture');
        return;
      }
    }
    let campaignResponse: { response: unknown } | null = null;
    const cpp = manifest.capture?.cpp;
    const cppReplayScope =
      manifest.flow === 'app-store-cpp' &&
      cpp &&
      isCppTarget(cpp.target) &&
      manifest.capture?.sharedSessionId &&
      cpp.scenes?.queue?.sessionId === manifest.capture.sharedSessionId &&
      typeof cpp.scenes.search?.boardId === 'string' &&
      cpp.scenes.search.boardId.trim().length > 0 &&
      cpp.scenes.queue.boardId === cpp.scenes.search.boardId &&
      (parsedBody.variables as { sessionId?: unknown } | undefined)?.sessionId === manifest.capture.sharedSessionId;
    if (!entry && (manifest.flow === 'app-store-campaign' || cppReplayScope) && operationName === 'JoinSession') {
      for (const candidate of manifest.graphql.filter((item) => item.operationName === 'JoinSession')) {
        try {
          if (!isFixtureFileWithinDirectory(fixturesDir, candidate.file)) {
            throw new Error('Invalid fixture path');
          }
          const fixture = JSON.parse(readFileSync(join(fixturesDir, candidate.file), 'utf8')) as GraphqlFixtureFile;
          campaignResponse = replayCampaignSessionResponse(query, parsedBody.variables, fixture);
          if (campaignResponse) {
            entry = candidate;
            break;
          }
        } catch {
          missGraphql(operationName, 'unreadable-fixture');
          return;
        }
      }
    }
    if (!entry) {
      // EXACT KEY FIRST, always: a batch that was recorded verbatim replays its
      // own recorded bytes. Only a batch nobody recorded as a whole is composed
      // out of the recorded ones — see `BATCHED_OPERATIONS` for why membership,
      // not the exact id list, is the stable key for these.
      if (replayComposedBatch(sendResponse, operationName, key.documentHash, hash12, parsedBody.variables)) {
        return;
      }
      // A declared default answers only an operation the set holds NOTHING for.
      // Once it has a fixture, an unrecorded variables set is a real miss.
      const hasRecordedFixture = manifest.graphql.some((recorded) => recorded.operationName === operationName);
      const replayDefault = hasRecordedFixture ? null : replayDefaultResponse(operationName);
      if (replayDefault) {
        emit({ event: 'default', operationName, hash12 });
        sendResponse(JSON.stringify(replayDefault.response));
        return;
      }
      missGraphql(operationName, 'no-fixture');
      return;
    }
    if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
      // Defense in depth: the manifest validator already refuses to load an
      // entry shaped like this, so reaching here means something wrote past
      // that check. Answer exactly like a fixture that was never recorded —
      // never follow the path.
      missGraphql(operationName, 'no-fixture');
      return;
    }

    const responseCacheKey = `${entry.file}\n${key.documentHash}`;
    let serializedResponse = replayResponseCache.get(responseCacheKey);
    if (serializedResponse === undefined) {
      try {
        const fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8')) as GraphqlFixtureFile;
        // A compatibility adapter can read same-set evidence on demand.
        const evidenceForOperation = (operationName: string): GraphqlFixtureFile[] =>
          manifest.graphql
            .filter((recorded) => recorded.operationName === operationName)
            .map((recorded) => {
              if (!isFixtureFileWithinDirectory(fixturesDir, recorded.file)) {
                throw new Error('Invalid fixture path');
              }
              return JSON.parse(readFileSync(join(fixturesDir, recorded.file), 'utf8')) as GraphqlFixtureFile;
            });
        const compatibility =
          campaignResponse ??
          (entry.documentHash !== key.documentHash
            ? (replayCompatibleFixtureResponse(query, fixture, {
                joinSessionFixtures: () => evidenceForOperation('JoinSession'),
                getSessionFixtures: () => evidenceForOperation('GetSession'),
              }) ??
              (manifest.flow === 'app-store-campaign' || cppReplayScope
                ? replayCampaignSessionResponse(query, parsedBody.variables, fixture)
                : null))
            : null);
        if (entry.documentHash !== key.documentHash && !compatibility) {
          missGraphql(operationName, 'document-changed');
          return;
        }
        // Preserve recorded errors. Compatibility is limited to known nullable
        // board fields, GetSession's recorded `isPermanent`, and the campaign's
        // recorded session projections.
        serializedResponse = JSON.stringify(compatibility?.response ?? fixture.response);
        const boundAddress = httpServer.address();
        if (!boundAddress || typeof boundAddress === 'string') {
          throw new Error('Replay asset origin is unavailable');
        }
        serializedResponse = bindFixtureAssetUrls(
          serializedResponse,
          `http://localhost:${boundAddress.port}`,
          manifest.static.map((asset) => asset.path),
        );
      } catch {
        // The startup check already read every fixture, so the file went
        // missing or was truncated DURING the run. Answer exactly like any
        // other miss — a 500 here would flip the app into "backend
        // unreachable" and bury the problem under a connectivity banner.
        missGraphql(operationName, 'unreadable-fixture');
        return;
      }
      replayResponseCache.set(responseCacheKey, serializedResponse);
    }
    hits += 1;
    emit({ event: 'hit', kind: 'graphql', operationName, hash12, composed: null, uncoveredCount: 0, uncoveredIds: [] });
    sendResponse(serializedResponse);
  };

  const handleGraphql = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const rawBody = await readRequestBody(request);
    const parsedBody = parseJsonBody(rawBody);
    if (Array.isArray(parsedBody)) {
      // graphql-request never batches, so an array means something else is
      // talking to us and its traffic was never recorded.
      misses += 1;
      emit({ event: 'miss', kind: 'route', method: 'POST', path: '/graphql (batched)' });
      sendJson(response, 400, { errors: [{ message: 'screenshot backend does not serve batched GraphQL requests' }] });
      return;
    }
    if (typeof parsedBody !== 'object' || parsedBody === null) {
      misses += 1;
      emit({ event: 'miss', kind: 'route', method: 'POST', path: '/graphql (unparseable)' });
      sendJson(response, 400, { errors: [{ message: 'screenshot backend could not parse the GraphQL body' }] });
      return;
    }
    // NOTE: every miss below answers 200 with a GraphQL `errors` array, never a
    // 5xx or an INTERNAL_SERVER_ERROR extension — those are what flip the
    // app's connectivity store into "backend unreachable"
    // (packages/mobile/src/lib/graphql/client.ts) and swap every screen for
    // the connectivity banner. A 200 miss instead makes graphql-request throw
    // a ClientError, which React Query reports as an errored query;
    // deriveOfflineQueryState (packages/mobile/src/hooks/use-offline-query-state.ts)
    // then renders that screen's own OfflineState placard with reason `error`
    // — not an empty list. The placard stays visible in the capture, which is
    // exactly what makes a miss noticeable at a glance, and the connectivity
    // store itself is never tripped.
    if (isRecording) {
      if (cppRecording && typeof (parsedBody as Record<string, unknown>).query === 'string') {
        const token =
          typeof request.headers.authorization === 'string'
            ? /^Bearer\s+(\S+)$/i.exec(request.headers.authorization)?.[1]
            : undefined;
        if (token) {
          await cppRecording.preparePreview(parsedBody as CppWsOperation, token);
        }
      }
      await recordGraphql(request, response, rawBody, parsedBody as Record<string, unknown>);
    } else {
      replayGraphql(
        (serializedResponse) => sendRawJson(response, 200, serializedResponse),
        parsedBody as Record<string, unknown>,
      );
    }
  };

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------

  const syntheticSession = (): { jwt: string; refreshToken: string; expiresAt: string } => {
    // Deliberately real wall-clock, not frozenNow: the app refreshes on an
    // expiry it computes itself, and a frozen (long past) expiry would send it
    // into a refresh loop for the whole capture. See REPLAY_SESSION_LIFETIME_MS
    // for why the lifetime itself also has to clear the app's own threshold.
    const expiresAt = new Date(Date.now() + REPLAY_SESSION_LIFETIME_MS);
    const claims = JSON.stringify({
      sub: manifest.accountUserId,
      iss: REPLAY_JWT_ISSUER,
      exp: Math.floor(expiresAt.getTime() / 1000),
    });
    return {
      // Three segments, so the app's own unverified decode finds the recorded
      // user id instead of reading the session as "no id".
      jwt: `${base64Url(REPLAY_JWT_HEADER_JSON)}.${base64Url(claims)}.${REPLAY_JWT_SIGNATURE}`,
      refreshToken: REPLAY_REFRESH_TOKEN,
      expiresAt: expiresAt.toISOString(),
    };
  };

  const recordAuth = async (
    request: IncomingMessage,
    response: ServerResponse,
    rawBody: Buffer,
    pathname: string,
  ): Promise<void> => {
    const upstreamResponse = await fetch(`${upstreamUrl}${pathname}`, {
      method: 'POST',
      headers: { ...forwardableHeaders(request.headers), 'content-type': 'application/json' },
      // Sent as text, not the Buffer: both bodies here are JSON, and `fetch`'s
      // BodyInit does not accept a Node Buffer under the DOM lib.
      body: rawBody.toString('utf8'),
    });
    const responseText = await upstreamResponse.text();
    response.writeHead(upstreamResponse.status, {
      'content-type': upstreamResponse.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(responseText),
    });
    response.end(responseText);

    if (!upstreamResponse.ok) {
      return;
    }
    const session = parseJsonBody(Buffer.from(responseText, 'utf8'));
    if (typeof session !== 'object' || session === null) {
      return;
    }
    // Held in memory so no fixture can be written carrying them. NEVER persisted.
    for (const field of ['jwt', 'refreshToken'] as const) {
      const token = (session as Record<string, unknown>)[field];
      if (typeof token === 'string' && token.length > 0) {
        sensitiveTokens.add(token);
      }
    }
    const liveJwt = (session as Record<string, unknown>).jwt;
    const subject = typeof liveJwt === 'string' ? jwtSubject(liveJwt) : null;
    if (!acceptRecordingSubject(subject) || (manifest.accountUserId && subject && manifest.accountUserId !== subject)) {
      emit({ event: 'upstream-error', operationName: 'NativeAuth', detail: 'recording-account-mismatch' });
      return;
    }
    const requestBody = parseJsonBody(rawBody);
    const email =
      typeof requestBody === 'object' && requestBody !== null ? (requestBody as { email?: unknown }).email : undefined;
    let manifestChanged = false;
    if (typeof email === 'string' && email.length > 0 && manifest.accountEmail !== email) {
      manifest.accountEmail = email;
      manifestChanged = true;
    }
    // The id, not the token: replay needs a jwt the app can read a `sub` out
    // of, and the live jwt itself must never reach disk. `/auth/native/refresh`
    // carries no email but does carry a jwt, so it fills this in too.
    if (subject && manifest.accountUserId !== subject) {
      manifest.accountUserId = subject;
      manifestChanged = true;
    }
    if (manifestChanged) {
      rewriteManifest();
    }
  };

  const replayCredentials = (response: ServerResponse, rawBody: Buffer): void => {
    const requestBody = parseJsonBody(rawBody);
    const email =
      typeof requestBody === 'object' && requestBody !== null ? (requestBody as { email?: unknown }).email : undefined;
    const submitted = typeof email === 'string' ? email : '';
    if (submitted.trim().toLowerCase() !== manifest.accountEmail.trim().toLowerCase()) {
      misses += 1;
      emit({ event: 'miss', kind: 'auth', email: submitted || '(none)', expectedEmail: manifest.accountEmail });
      sendJson(response, 401, { error: 'screenshot fixtures were recorded for a different account' });
      return;
    }
    hits += 1;
    emit({ event: 'hit', kind: 'auth', route: 'credentials' });
    sendJson(response, 200, syntheticSession());
  };

  // -------------------------------------------------------------------------
  // GET /static/*
  // -------------------------------------------------------------------------

  const recordStatic = async (response: ServerResponse, pathname: string, query: string): Promise<void> => {
    const subject = query ? `${pathname}?${query}` : pathname;
    // PROD answers /static/* with a 302 to a CDN. Follow it for the bytes, but
    // key by what the app asked for — the CDN URL is not stable.
    let bytes: Buffer;
    let contentType: string;
    let status: number;
    if (options.staticRecording) {
      ({ bytes, contentType } = await options.staticRecording.download(pathname, query));
      status = 200;
    } else {
      const upstreamResponse = await fetch(`${upstreamUrl}${subject}`, { redirect: 'follow' });
      bytes = Buffer.from(await upstreamResponse.arrayBuffer());
      contentType = upstreamResponse.headers.get('content-type') ?? 'application/octet-stream';
      status = upstreamResponse.status;
    }
    response.writeHead(status, { 'content-type': contentType, 'content-length': bytes.length });
    response.end(bytes);
    if (status < 200 || status >= 300) {
      return;
    }
    if (staticIndex.has(subject)) {
      return;
    }

    const key = staticFixtureKey(pathname, new URLSearchParams(query), sha256Hex);
    const relativeFile = `static/${key}.${assetExtension(contentType, pathname)}`;
    mkdirSync(join(fixturesDir, 'static'), { recursive: true });
    writeFileSync(join(fixturesDir, relativeFile), bytes);
    const entry: StaticManifestEntry = { path: pathname, query, file: relativeFile, contentType, bytes: bytes.length };
    manifest.static.push(entry);
    staticIndex.set(subject, entry);
    const recordedAt = new Date().toISOString();
    options.staticRecording?.recorded(entry, recordedAt);
    recordedAtInstants.push(recordedAt);
    recorded += 1;
    emit({ event: 'recorded', kind: 'static', subject, file: relativeFile });
    rewriteManifest();
  };

  const replayStatic = (response: ServerResponse, pathname: string, query: string): void => {
    const subject = query ? `${pathname}?${query}` : pathname;
    const entry = staticIndex.get(subject);
    if (!entry) {
      misses += 1;
      emit({ event: 'miss', kind: 'static', subject });
      sendJson(response, 404, { error: `no recorded asset for ${subject}` });
      return;
    }
    if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
      // Same belt-and-braces as the graphql path: answer like nothing was
      // ever recorded rather than trust an entry.file the validator should
      // already have refused to load.
      misses += 1;
      emit({ event: 'miss', kind: 'static', subject });
      sendJson(response, 404, { error: `no recorded asset for ${subject}` });
      return;
    }
    let bytes: Buffer;
    try {
      bytes = entry.response
        ? readCppBackgroundFile(fixturesDir, entry.file)
        : readFileSync(join(fixturesDir, entry.file));
      assertCppNegativeStaticEntry(entry, bytes, nativeBackgroundPlan, nativeBackgroundSources, manifest.frozenNow);
    } catch {
      // Deleted or truncated after the startup check — a miss, not a 500.
      misses += 1;
      emit({ event: 'miss', kind: 'static', subject });
      sendJson(response, 404, { error: `no recorded asset for ${subject}` });
      return;
    }
    hits += 1;
    emit({ event: 'hit', kind: 'static', subject });
    response.writeHead(entry.response?.status ?? 200, {
      'content-type': entry.contentType,
      'content-length': bytes.length,
    });
    response.end(bytes);
  };

  // -------------------------------------------------------------------------
  // Routing
  // -------------------------------------------------------------------------

  const currentStats = (): ScreenshotBackendStats => ({
    mode,
    processInstanceId,
    fixtureManifestSHA256,
    hits,
    misses,
    recorded,
    redacted,
    fixtures: { graphql: manifest.graphql.length, static: manifest.static.length },
  });

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const requestUrl = new URL(request.url ?? '/', 'http://screenshot-backend.local');
    const pathname = requestUrl.pathname;
    const method = request.method ?? 'GET';

    if (method === 'POST' && pathname === '/graphql') {
      await handleGraphql(request, response);
      return;
    }
    if (method === 'POST' && (pathname === '/auth/native/credentials' || pathname === '/auth/native/refresh')) {
      const rawBody = await readRequestBody(request);
      if (isRecording) {
        await recordAuth(request, response, rawBody, pathname);
      } else if (pathname === '/auth/native/credentials') {
        replayCredentials(response, rawBody);
      } else {
        hits += 1;
        emit({ event: 'hit', kind: 'auth', route: 'refresh' });
        sendJson(response, 200, syntheticSession());
      }
      return;
    }
    if (method === 'GET' && (pathname.startsWith('/static/') || pathname === '/api/internal/board-render')) {
      const query = sortedQueryString(requestUrl.searchParams);
      if (isRecording) {
        await recordStatic(response, pathname, query);
      } else {
        replayStatic(response, pathname, query);
      }
      return;
    }
    if (method === 'GET' && (pathname === '/health' || pathname === '/health/db')) {
      // The shape backend-reachability.ts classifies as `healthy`: a 200 whose
      // JSON body carries `status: "healthy"`.
      sendJson(response, 200, { status: 'healthy', database: { reachable: true }, screenshotBackend: true });
      return;
    }
    if (method === 'GET' && pathname === '/__screenshot-backend/status') {
      sendJson(response, 200, currentStats());
      return;
    }
    if (method === 'GET' && pathname === '/__screenshot-backend/cpp-grade-count') {
      if (!isRecording || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')) {
        sendJson(response, 403, { error: 'CPP grade count is restricted to local recording' });
        return;
      }
      try {
        if (cppGradeCountFailed) {
          throw new Error('Count changed during recording');
        }
        const fixtures = readCppCountFixtures(fixturesDir, manifest);
        assertCppGradeCountProof(manifest, fixtures);
        const proof = resolveCppGradeCountProof(manifest, fixtures);
        sendJson(response, 200, {
          proof,
          selector: cppRecordedCountSelector(proof.totalCount, requestUrl.searchParams.get('locale') ?? ''),
        });
      } catch {
        sendJson(response, 409, { error: 'CPP exact grade count proof is unavailable' });
      }
      return;
    }

    // Deliberately NOT proxied, in either mode. An unrecognised call is the one
    // thing a capture must learn about: proxying it would make the replay run
    // depend on PROD without anybody noticing.
    misses += 1;
    emit({ event: 'miss', kind: 'route', method, path: pathname });
    sendJson(response, 404, { error: `screenshot backend does not serve ${method} ${pathname}` });
  };

  const httpServer: Server = createServer((request, response) => {
    void route(request, response).catch((routeError: unknown) => {
      const detail = routeError instanceof Error ? routeError.message : String(routeError);
      if (!response.headersSent) {
        sendJson(response, 500, { error: `screenshot backend failed: ${detail}` });
      } else {
        response.end();
      }
    });
  });

  // -------------------------------------------------------------------------
  // graphql-ws: frozen replay snapshots and explicitly scoped CPP recording
  // -------------------------------------------------------------------------

  // Ordinary recording remains inert. An authorized CPP uses one real owned
  // session connection; only its native join and initial snapshots reach disk.
  // Replay serves manifest-listed snapshots through the same key/document
  // validation and cache as HTTP.
  const webSocketServer = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => (protocols.has('graphql-transport-ws') ? 'graphql-transport-ws' : false),
  });

  // A malformed frame (bad RSV bits, an unmasked client frame, …) emits
  // `error` on the socket; without a listener Node treats that as unhandled
  // and crashes the whole process over one bad client.
  webSocketServer.on('error', (error: Error) => {
    emit({ event: 'ws-error', message: error.message });
  });

  webSocketServer.on('connection', (socket: WebSocket) => {
    let initialized = false;
    let cppToken = '';
    const cppOperations = new Map<string, { cancelled: boolean; cleanup?: () => void }>();
    socket.on('close', () => {
      for (const operation of cppOperations.values()) {
        operation.cancelled = true;
        operation.cleanup?.();
      }
      cppOperations.clear();
    });
    const subscriptionIds = new Set<string>();
    const invalidMessage = (): void => {
      misses += 1;
      emit({ event: 'miss', kind: 'route', method: 'WS', path: '/graphql (invalid message)' });
      socket.close(4400, 'Invalid screenshot GraphQL message');
    };
    socket.on('error', () => {
      // A malformed frame from one client must not take the server down —
      // `ws` already terminated this socket; nothing else to do here.
    });
    socket.on('message', (rawMessage) => {
      const message: unknown = ((): unknown => {
        try {
          return JSON.parse(rawFrameText(rawMessage));
        } catch {
          return null;
        }
      })();
      if (typeof message !== 'object' || message === null || Array.isArray(message)) {
        invalidMessage();
        return;
      }
      const messageType = (message as { type?: unknown }).type;
      if (messageType === 'connection_init') {
        if (initialized) {
          socket.close(4429, 'Too many initialization requests');
          return;
        }
        initialized = true;
        const initPayload = (message as { payload?: { authToken?: unknown } }).payload;
        if (typeof initPayload?.authToken === 'string') {
          cppToken = initPayload.authToken;
        }
        socket.send(JSON.stringify({ type: 'connection_ack' }));
        emit({ event: 'ws-ack' });
        return;
      }
      if (messageType === 'ping') {
        socket.send(JSON.stringify({ type: 'pong' }));
        return;
      }
      if (messageType === 'subscribe') {
        if (!initialized) {
          socket.close(4401, 'Connection not initialized');
          return;
        }
        const id = (message as { id?: unknown }).id;
        const payload = (message as { payload?: unknown }).payload;
        if (
          typeof id !== 'string' ||
          id.length === 0 ||
          typeof payload !== 'object' ||
          payload === null ||
          Array.isArray(payload)
        ) {
          invalidMessage();
          return;
        }
        const operation = payload as Record<string, unknown>;
        if (
          typeof operation.query !== 'string' ||
          operation.query.trim().length === 0 ||
          (operation.operationName !== undefined &&
            operation.operationName !== null &&
            (typeof operation.operationName !== 'string' || !/^[A-Za-z_]\w*$/.test(operation.operationName))) ||
          (operation.variables !== undefined &&
            operation.variables !== null &&
            (typeof operation.variables !== 'object' || Array.isArray(operation.variables)))
        ) {
          invalidMessage();
          return;
        }
        if (subscriptionIds.has(id)) {
          socket.close(4409, 'Subscriber already exists');
          return;
        }
        const operationName = resolveOperationName(operation) ?? 'anonymous';
        emit({ event: 'ws-subscribe', operationName });
        if (isRecording) {
          if (cppRecording && ['JoinSession', 'QueueUpdates', 'SessionUpdates'].includes(operationName)) {
            subscriptionIds.add(id);
            const pending = { cancelled: false, cleanup: undefined as (() => void) | undefined };
            cppOperations.set(id, pending);
            const current = () => !pending.cancelled && cppOperations.get(id) === pending && socket.readyState === 1;
            void cppRecording
              .subscribe(
                id,
                operation as unknown as CppWsOperation,
                cppToken,
                (frame) => {
                  if (!current()) {
                    return;
                  }
                  if (
                    options.nativeJoinRecording &&
                    frame.type === 'next' &&
                    graphqlFixtureKey(
                      { operationName, query: String(operation.query), variables: operation.variables },
                      sha256Hex,
                    ).documentHash === graphqlFixtureKey(options.nativeJoinRecording, sha256Hex).documentHash &&
                    graphqlFixtureKey(
                      { operationName, query: String(operation.query), variables: operation.variables },
                      sha256Hex,
                    ).variablesHash === graphqlFixtureKey(options.nativeJoinRecording, sha256Hex).variablesHash
                  ) {
                    try {
                      assertCppNativeJoinResponse(frame.payload, nativeBackgroundPlan!.sessionId);
                    } catch {
                      emit({ event: 'upstream-error', operationName, detail: 'cpp-native-join-response-rejected' });
                      socket.send(
                        JSON.stringify({
                          id,
                          type: 'error',
                          payload: [{ message: 'CPP native join response rejected' }],
                        }),
                      );
                      return;
                    }
                    persistRecordedResponse(
                      operation,
                      JSON.stringify(frame.payload),
                      200,
                      null,
                      nativeBackgroundPlan!.accountUserId,
                    );
                  }
                  socket.send(JSON.stringify(frame));
                  if (frame.type === 'complete' || frame.type === 'error') {
                    pending.cancelled = true;
                    pending.cleanup?.();
                    cppOperations.delete(id);
                    subscriptionIds.delete(id);
                  }
                },
                current,
              )
              .then((cleanup) => {
                if (!cleanup) {
                  return;
                }
                if (!current()) {
                  cleanup();
                } else {
                  pending.cleanup = cleanup;
                }
              })
              .catch(() => {
                emit({ event: 'upstream-error', operationName, detail: 'cpp-owned-session-validation-failed' });
                if (current()) {
                  socket.send(
                    JSON.stringify({
                      id,
                      type: 'error',
                      payload: [{ message: 'CPP owned-session transport validation failed' }],
                    }),
                  );
                  cppOperations.delete(id);
                  subscriptionIds.delete(id);
                }
              });
          }
          return;
        }
        // Screenshot documents begin with their operation, optionally preceded
        // by comments. Exact document hashing below still rejects changed text.
        const subscriptionDeclaration = operation.query.match(
          /^\s*(?:#[^\r\n]*(?:\r?\n|$)\s*)*subscription\b(?:\s+([A-Za-z_]\w*))?/,
        );
        const isSubscription = subscriptionDeclaration !== null;
        if (isSubscription) {
          subscriptionIds.add(id);
        }
        if (
          isSubscription &&
          subscriptionDeclaration[1] === operationName &&
          PASSIVE_SCREENSHOT_SUBSCRIPTIONS.has(operationName) &&
          !manifest.graphql.some((entry) => entry.operationName === operationName)
        ) {
          return;
        }

        replayGraphql((serializedResponse) => {
          socket.send(`{"id":${JSON.stringify(id)},"type":"next","payload":${serializedResponse}}`);
        }, operation);
        if (!isSubscription) {
          socket.send(JSON.stringify({ id, type: 'complete' }));
        }
        return;
      }
      if (messageType === 'complete') {
        const id = (message as { id?: unknown }).id;
        if (typeof id !== 'string' || id.length === 0) {
          invalidMessage();
        } else {
          subscriptionIds.delete(id);
          const pending = cppOperations.get(id);
          if (pending) {
            pending.cancelled = true;
            pending.cleanup?.();
            cppOperations.delete(id);
          }
        }
        return;
      }
      if (messageType !== 'pong') {
        invalidMessage();
      }
    });
  });

  httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const upgradeUrl = new URL(request.url ?? '/', 'http://screenshot-backend.local');
    if (upgradeUrl.pathname !== '/graphql') {
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (socketConnection) => {
      webSocketServer.emit('connection', socketConnection, request);
    });
  });

  /**
   * Every manifest entry checked against the bytes actually on disk, BEFORE
   * replay starts serving.
   *
   * A capture is a long, expensive, mostly-unattended run, and a fixture that
   * turns out to be truncated or missing halfway through it costs the whole
   * capture — while at request time all it can honestly do is answer a miss.
   * So the fixture set is proved readable up front: every graphql fixture is
   * parsed and checked against the key the manifest filed it under, and every
   * static file's size is compared with the recorded byte count.
   */
  const unusableFixtureProblems = (): string[] => {
    const problems: string[] = [];
    for (const entry of manifest.graphql) {
      const label = `${entry.file} (${entry.operationName})`;
      if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
        problems.push(`${label} resolves outside the fixtures directory`);
        continue;
      }
      let fixture: unknown;
      try {
        fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8'));
      } catch (readError) {
        const detail = readError instanceof Error ? readError.message : String(readError);
        problems.push(`${label} could not be read as JSON: ${detail}`);
        continue;
      }
      if (typeof fixture !== 'object' || fixture === null || Array.isArray(fixture)) {
        problems.push(`${label} is not a JSON object`);
        continue;
      }
      const recorded = fixture as Partial<GraphqlFixtureFile>;
      if (recorded.formatVersion !== SCREENSHOT_FIXTURE_FORMAT_VERSION) {
        problems.push(`${label} has formatVersion ${JSON.stringify(recorded.formatVersion)}`);
        continue;
      }
      // A fixture that disagrees with the entry pointing at it would replay
      // one operation's body under another operation's key.
      for (const field of ['operationName', 'documentHash', 'variablesHash'] as const) {
        if (recorded[field] !== entry[field]) {
          problems.push(
            `${label} has ${field} ${JSON.stringify(recorded[field])}, but the manifest says ${entry[field]}`,
          );
        }
      }
      if (!Object.hasOwn(recorded, 'response')) {
        problems.push(`${label} has no recorded response`);
      } else {
        try {
          bindFixtureAssetUrls(
            JSON.stringify(recorded.response),
            'http://localhost',
            manifest.static.map((asset) => asset.path),
          );
        } catch {
          problems.push(`${label} contains an invalid or unbundled reserved screenshot asset reference`);
        }
      }
    }
    for (const entry of manifest.static) {
      const label = `${entry.file} (${entry.path})`;
      if (!isFixtureFileWithinDirectory(fixturesDir, entry.file)) {
        problems.push(`${label} resolves outside the fixtures directory`);
        continue;
      }
      let byteLength: number;
      try {
        byteLength = statSync(join(fixturesDir, entry.file)).size;
      } catch (statError) {
        const detail = statError instanceof Error ? statError.message : String(statError);
        problems.push(`${label} could not be read: ${detail}`);
        continue;
      }
      if (byteLength !== entry.bytes) {
        problems.push(`${label} is ${byteLength} bytes, but the manifest recorded ${entry.bytes}`);
      }
    }
    return problems;
  };

  return {
    listen(port: number, host: '127.0.0.1' | '0.0.0.0' = '0.0.0.0'): Promise<number> {
      return new Promise<number>((resolve, reject) => {
        if (!isRecording) {
          const fixtureProblems = unusableFixtureProblems();
          if (fixtureProblems.length > 0) {
            reject(
              new Error(
                [
                  `${fixtureProblems.length} recorded fixture(s) under ${fixturesDir} cannot be replayed:`,
                  ...fixtureProblems.map((problem) => `  - ${problem}`),
                  `record one again with \`${RE_RECORD_COMMAND}\`.`,
                ].join('\n'),
              ),
            );
            return;
          }
        }
        const onListenError = (listenError: Error): void => reject(listenError);
        httpServer.once('error', onListenError);
        // USB-reversed Android captures can bind only to loopback. Existing
        // store-capture callers retain their explicit network-accessible default.
        httpServer.listen(port, host, () => {
          httpServer.removeListener('error', onListenError);
          const address = httpServer.address();
          const boundPort = typeof address === 'object' && address !== null ? address.port : port;
          emit({
            event: 'ready',
            mode,
            port: boundPort,
            fixturesDir,
            frozenNow,
            graphqlCount: manifest.graphql.length,
            staticCount: manifest.static.length,
          });
          resolve(boundPort);
        });
      });
    },
    close(): Promise<void> {
      // The final rewrite is belt-and-braces: the manifest is already rewritten
      // after every new entry, so a SIGTERM mid-capture still leaves a manifest
      // that matches the files on disk.
      if (isRecording) {
        rewriteManifest();
      }
      cppRecording?.close();
      for (const socket of webSocketServer.clients) {
        socket.terminate();
      }
      return new Promise<void>((resolve) => {
        webSocketServer.close(() => {
          httpServer.close(() => resolve());
          httpServer.closeAllConnections();
        });
      });
    },
    stats: currentStats,
  };
}

/** Every file the fixture set actually holds, relative to `fixturesDir`. Used by tests and tooling. */
export function listFixtureFiles(fixturesDir: string): string[] {
  const files: string[] = [];
  const walk = (relativeDir: string): void => {
    const absoluteDir = join(fixturesDir, relativeDir);
    if (!existsSync(absoluteDir)) {
      return;
    }
    for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(relativePath);
      } else {
        files.push(relativePath);
      }
    }
  };
  walk('');
  return files.sort();
}
