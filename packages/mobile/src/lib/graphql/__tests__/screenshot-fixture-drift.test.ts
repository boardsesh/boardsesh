/**
 * The screenshot fixture set, checked against the operations the app actually
 * sends today.
 *
 * A recorded fixture is a frozen copy of what the backend answered months ago.
 * Nothing in the repo makes it rot loudly: a document that grew a field misses
 * its fixture only when a capture runs (on a macOS runner, on demand), and a
 * fixture whose body quietly lost a field never misses at all — the screen just
 * renders a blank. This test moves both failures onto every PR, and it also
 * validates the whole mobile operation set against the schema, which nothing
 * else did.
 *
 * The three checks:
 *   (a) every document mobile sends parses and validates against the schema;
 *   (b) every manifest entry still names a document the app has, at the hash it
 *       was recorded at, and each fixture's own hashes recompute from its bytes;
 *   (c) every field the current document selects is present in the recorded
 *       response.
 *
 * The mobile global setup downloads and verifies the pinned snapshot first.
 * Missing fixtures fail the project setup instead of silently skipping coverage.
 *
 * `scripts/lib/screenshot-fixtures.ts` is imported by relative path on purpose —
 * it is a pure module with no `node:` imports, kept that way so this
 * React Native test project can share the exact keying the backend records with.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { Kind, buildSchema, parse, validate, type DocumentNode, type GraphQLSchema } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';
import { listSyncPullDocuments } from '@boardsesh/offline-sync';
import { BOARD_TYPES } from '@boardsesh/profile-stats';

import * as mobileOperations from '../operations';
import * as sharedOperations from '@boardsesh/graphql/operations';
import * as sharedTicks from '@boardsesh/graphql/operations/ticks';
import * as sharedSprayWalls from '@boardsesh/graphql/operations/spray-walls';
import * as sharedSprayDetection from '@boardsesh/graphql/operations/spray-detection';
import * as sharedSprayTraining from '@boardsesh/graphql/operations/spray-training';
import * as sharedAccount from '@boardsesh/graphql/operations/account';
import * as sharedUserDataExport from '@boardsesh/graphql/operations/user-data-export';
import * as sharedActivityFeed from '@boardsesh/graphql/operations/activity-feed';
import * as sharedBetaLinks from '@boardsesh/graphql/operations/beta-links';
import * as sharedBoardPresence from '@boardsesh/graphql/operations/board-presence';
import * as sharedBoards from '@boardsesh/graphql/operations/boards';
import * as sharedFavorites from '@boardsesh/graphql/operations/favorites';
import * as sharedGyms from '@boardsesh/graphql/operations/gyms';
import * as sharedIntegrations from '@boardsesh/graphql/operations/integrations';
import * as sharedConnectedApps from '@boardsesh/graphql/operations/connected-apps';
import * as sharedLiveSessions from '@boardsesh/graphql/operations/live-sessions';
import * as sharedNewClimbFeed from '@boardsesh/graphql/operations/new-climb-feed';
import * as sharedPlaylists from '@boardsesh/graphql/operations/playlists';
import * as sharedProposals from '@boardsesh/graphql/operations/proposals';
import * as sharedQa from '@boardsesh/graphql/operations/qa';
import * as sharedQueueSession from '@boardsesh/graphql/operations/queue-session';
import * as sharedSessionWorkouts from '@boardsesh/graphql/operations/session-workouts';
import * as sharedAppWorkouts from '@boardsesh/graphql/operations/app-workouts';
import * as sharedPartnerSessionHistory from '@boardsesh/graphql/operations/partner-session-history';
import * as sharedPrivacy from '@boardsesh/graphql/operations/privacy';
import * as sharedNotifications from '@boardsesh/graphql/operations/notifications';
import * as sharedAnalyticsConsent from '@boardsesh/graphql/operations/analytics-consent';
import * as sharedProjectNewsEmail from '@boardsesh/graphql/operations/project-news-email';
import * as sharedAppleAdsAttribution from '@boardsesh/graphql/operations/apple-ads-attribution';
import * as sharedOfflineWriteDelivery from '@boardsesh/graphql/operations/offline-write-delivery';
import * as sharedDirectoryReports from '@boardsesh/graphql/operations/directory-reports';

import {
  BATCHED_OPERATIONS,
  REPLAY_DEFAULT_RESPONSES,
  RE_RECORD_COMMAND,
  batchRequestIds,
  canonicalJson,
  indexBatchItemsById,
  normalizeDocument,
  replayCompatibleFixtureResponse,
  resolveOperationName,
  stripIgnoredVariablePaths,
  findUnpseudonymisedPersonFields,
  validateScreenshotFixtureManifest,
  type GraphqlFixtureFile,
  type ReplayCompatibilityEvidence,
  type ScreenshotFixtureManifest,
} from '../../../../../../scripts/lib/screenshot-fixtures';
import { fixtureSnapshotDirectory } from '../../../../../../scripts/lib/screenshot-fixture-snapshot';
import { checkSelectionCoverage } from './fixture-selection-coverage';
import { QUERIES_NO_CAPTURE_SENDS } from './screenshot-unsent-queries';

const MOBILE_OPERATIONS_PATH = 'packages/mobile/src/lib/graphql/operations.ts';
const MOBILE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPO_ROOT = join(MOBILE_ROOT, '..', '..');
const MOBILE_OPERATIONS_ABSOLUTE_PATH = join(MOBILE_ROOT, 'src', 'lib', 'graphql', 'operations.ts');
const FIXTURES_DIR = fixtureSnapshotDirectory();
const MANIFEST_PATH = join(FIXTURES_DIR, 'manifest.json');

/**
 * Every `packages/shared/*-react` package mobile depends on, resolved to its
 * `src` directory.
 *
 * A shared `*-react` package (`@boardsesh/board-react`, `@boardsesh/playlists-react`,
 * …) sends GraphQL documents from its own hooks — `use-logbook.ts` sends
 * `GetTicks`, `use-discover-playlists.ts` sends `DiscoverPlaylists` — so the
 * import scanner has to read its source too, not just `packages/mobile/src`
 * and `packages/mobile/app`. Derived from `packages/mobile/package.json`
 * rather than hand-listed so a newly added `*-react` dependency is picked up
 * automatically; each resolved directory is asserted to exist so a renamed
 * package fails loudly here instead of silently shrinking the registry.
 */
function resolveSharedReactPackageRoots(): string[] {
  const mobilePackageJsonPath = join(MOBILE_ROOT, 'package.json');
  const mobilePackageJson = JSON.parse(readFileSync(mobilePackageJsonPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const dependencyNames = [
    ...Object.keys(mobilePackageJson.dependencies ?? {}),
    ...Object.keys(mobilePackageJson.devDependencies ?? {}),
  ];
  const reactPackageNames = dependencyNames.filter((name) => /^@boardsesh\/.+-react$/.test(name));
  return reactPackageNames
    .map((name) => {
      const packageDirName = name.slice('@boardsesh/'.length);
      const packageSrcDir = join(REPO_ROOT, 'packages', 'shared', packageDirName, 'src');
      if (!existsSync(packageSrcDir)) {
        throw new Error(
          `packages/mobile/package.json depends on ${name}, which should resolve to ${packageSrcDir}, but that ` +
            `directory does not exist. The package was likely renamed or moved — update resolveSharedReactPackageRoots.`,
        );
      }
      return packageSrcDir;
    })
    .sort();
}

/**
 * Every directory the shared-import scanner (and the F10 unscannable-import
 * guard beside it) reads: mobile's own `src` and `app`, plus every
 * `*-react` package mobile depends on.
 */
const SCAN_ROOTS = [join(MOBILE_ROOT, 'src'), join(MOBILE_ROOT, 'app'), ...resolveSharedReactPackageRoots()];

/**
 * The store flow's spine. If any of these has no fixture, a capture is reading
 * live data for the screen the whole set is built around, and the screenshots
 * are back to moving whenever PROD does.
 *
 * `GetSessionGroupedFeed` is the one that lives in the shared package rather
 * than mobile's own operations.ts — the You tab's session feed.
 */
const REQUIRED_STORE_FLOW_OPERATIONS = [
  'GetProfile',
  'GetMyBoards',
  'SearchClimbs',
  'GetClimb',
  'GetSessionGroupedFeed',
] as const;

/**
 * The floor under the registry. Not a target — just enough that a resolution
 * change which silently emptied one of the three sources fails here instead of
 * turning the checks below into no-ops.
 */
const MINIMUM_REGISTRY_DOCUMENTS = 55;

const SHARED_OPERATION_MODULES: Record<string, Record<string, unknown>> = {
  '@boardsesh/graphql/operations/offline-write-delivery': sharedOfflineWriteDelivery,
  '@boardsesh/graphql/operations/directory-reports': sharedDirectoryReports,
  '@boardsesh/graphql/operations/apple-ads-attribution': sharedAppleAdsAttribution,
  '@boardsesh/graphql/operations/privacy': sharedPrivacy,
  '@boardsesh/graphql/operations/analytics-consent': sharedAnalyticsConsent,
  '@boardsesh/graphql/operations/project-news-email': sharedProjectNewsEmail,
  '@boardsesh/graphql/operations/notifications': sharedNotifications,
  '@boardsesh/graphql/operations': sharedOperations,
  '@boardsesh/graphql/operations/ticks': sharedTicks,
  '@boardsesh/graphql/operations/spray-walls': sharedSprayWalls,
  '@boardsesh/graphql/operations/spray-detection': sharedSprayDetection,
  '@boardsesh/graphql/operations/spray-training': sharedSprayTraining,
  '@boardsesh/graphql/operations/account': sharedAccount,
  '@boardsesh/graphql/operations/user-data-export': sharedUserDataExport,
  '@boardsesh/graphql/operations/activity-feed': sharedActivityFeed,
  '@boardsesh/graphql/operations/beta-links': sharedBetaLinks,
  '@boardsesh/graphql/operations/board-presence': sharedBoardPresence,
  '@boardsesh/graphql/operations/boards': sharedBoards,
  '@boardsesh/graphql/operations/favorites': sharedFavorites,
  '@boardsesh/graphql/operations/gyms': sharedGyms,
  '@boardsesh/graphql/operations/integrations': sharedIntegrations,
  '@boardsesh/graphql/operations/connected-apps': sharedConnectedApps,
  '@boardsesh/graphql/operations/live-sessions': sharedLiveSessions,
  '@boardsesh/graphql/operations/new-climb-feed': sharedNewClimbFeed,
  '@boardsesh/graphql/operations/playlists': sharedPlaylists,
  '@boardsesh/graphql/operations/proposals': sharedProposals,
  '@boardsesh/graphql/operations/qa': sharedQa,
  '@boardsesh/graphql/operations/queue-session': sharedQueueSession,
  '@boardsesh/graphql/operations/session-workouts': sharedSessionWorkouts,
  '@boardsesh/graphql/operations/app-workouts': sharedAppWorkouts,
  '@boardsesh/graphql/operations/partner-session-history': sharedPartnerSessionHistory,
};

// Build the schema inside this test's own `graphql` instance. Importing a
// prebuilt schema object crosses two installed copies of graphql-js, which
// `validate()` rejects outright — same reason the backend's
// operations-schema-validation.test.ts builds its own.
let schema: GraphQLSchema;
try {
  schema = buildSchema(typeDefs.join('\n\n'));
} catch (schemaError) {
  throw new Error(`Failed to build the schema from shared-schema typeDefs: ${(schemaError as Error).message}`);
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Whether a namespace export is an operation document mobile can send, as
 * opposed to a bare fragment (`PLAYLIST_FIELDS`), a type, or a helper.
 *
 * Delegates to `resolveOperationName` — the same resolver the backend uses to
 * key a fixture — rather than re-deriving the check: several operations
 * (`GetAllUserPlaylists`, `GetMyPinnedPlaylists`) are built as
 * `` gql`${PLAYLIST_FIELDS} query …` ``, so the exported STRING starts with the
 * interpolated fragment's text, not the `query` keyword. An anchored
 * `/^\s*(query|…)/` check rejects those outright; `resolveOperationName`
 * already searches the whole document for the operation keyword, which is
 * exactly the classification this needs.
 */
function isOperationDocument(value: unknown): value is string {
  return typeof value === 'string' && resolveOperationName({ query: value }) !== null;
}

interface RegisteredDocument {
  operationName: string;
  document: string;
  normalized: string;
  documentHash: string;
  /** Where it came from, for the failure message. */
  source: string;
}

// ---------------------------------------------------------------------------
// What mobile imports from the shared operations package
// ---------------------------------------------------------------------------

const SHARED_IMPORT_PATTERN = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*'(@boardsesh\/graphql\/operations[^']*)'/g;

/**
 * Import forms this file's registry CANNOT see: only a named `import { … }`
 * form (matched by `SHARED_IMPORT_PATTERN` above) is scanned. A namespace
 * import, a default import, or a bare re-export would let an operation ship
 * without ever reaching the registry — silently turning every check below
 * into a no-op for that document — so `findUnscannableSharedOperationImports`
 * fails the file outright instead of quietly missing it.
 *
 * (Deliberately not spelling out an example `from '@boardsesh/graphql/…'`
 * literal in this comment: the scanners below match raw file TEXT, not an AST,
 * so a fake import statement here would be indistinguishable from a real one —
 * see the guard's own tests, which use inline string samples for exactly this
 * reason.)
 */
const UNSCANNABLE_SHARED_IMPORT_PATTERNS: ReadonlyArray<{ pattern: RegExp; describe: string }> = [
  {
    pattern: /import\s+\*\s+as\s+\w+\s+from\s*'(@boardsesh\/graphql\/operations[^']*)'/g,
    describe: 'a namespace import (`import * as … from`)',
  },
  {
    pattern: /import\s+\w+\s*(?:,\s*\{[^}]*\})?\s*from\s*'(@boardsesh\/graphql\/operations[^']*)'/g,
    describe: 'a default import (`import … from`)',
  },
  {
    pattern: /export\s+\{[^}]*\}\s*from\s*'(@boardsesh\/graphql\/operations[^']*)'/g,
    describe: 'a re-export (`export { … } from`)',
  },
];

/**
 * Every import of `@boardsesh/graphql/operations*` in `sourceText` that this
 * test's registry cannot see, described for a failure message. Pure — no `fs`,
 * so it can be exercised with an inline string sample.
 */
export function findUnscannableSharedOperationImports(sourceText: string, sourceLabel: string): string[] {
  const problems: string[] = [];
  for (const { pattern, describe } of UNSCANNABLE_SHARED_IMPORT_PATTERNS) {
    for (const match of sourceText.matchAll(pattern)) {
      problems.push(
        `${sourceLabel} imports ${describe} '${match[1]}' — this test only scans named ` +
          `\`import { … }\` forms; rewrite it as one, or the operations it carries will never be ` +
          `checked against the schema or the fixture set.`,
      );
    }
  }
  return problems;
}

function listSourceFiles(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      listSourceFiles(full, files);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

/**
 * The exact names mobile pulls out of the shared operations package, by
 * module — scanned across `SCAN_ROOTS` (mobile's own `src`/`app` plus every
 * `*-react` package it depends on, since those hooks send documents too).
 *
 * Read from source rather than namespace-importing every module wholesale: the
 * package index alone re-exports ~180 documents, most of them web-only, and a
 * registry padded with operations this app never sends would weaken every check
 * below into "some document somewhere matched".
 */
function collectSharedImports(): Map<string, Set<string>> {
  const byModule = new Map<string, Set<string>>();
  const files = SCAN_ROOTS.flatMap((root) => listSourceFiles(root));
  const unscannable: string[] = [];
  for (const file of files) {
    const sourceText = readFileSync(file, 'utf8');
    // Skip files this guard would only ever false-positive on:
    //   - `__tests__` files are never product code the app can send from — and
    //     this very test file legitimately namespace-imports every shared
    //     operations module up top to build SHARED_OPERATION_MODULES, plus
    //     carries fake import statements as inline string samples for the
    //     guard's own tests below.
    //   - mobile's own operations.ts, which re-exports a few documents from the
    //     shared package (`export { TOGGLE_FAVORITE, … } from
    //     '@boardsesh/graphql/operations/favorites'`) — that file is already
    //     scanned exhaustively via the `mobileOperations` namespace import
    //     above (a re-export shows up on the namespace object like any other
    //     export), so it is never actually invisible to the registry.
    if (!file.includes('/__tests__/') && file !== MOBILE_OPERATIONS_ABSOLUTE_PATH) {
      unscannable.push(...findUnscannableSharedOperationImports(sourceText, file));
    }
    for (const match of sourceText.matchAll(SHARED_IMPORT_PATTERN)) {
      if (match[1]) {
        continue;
      } // `import type { … }` never carries a document
      const names = byModule.get(match[3]) ?? new Set<string>();
      for (const clause of match[2].split(',')) {
        const trimmed = clause.trim();
        if (!trimmed || trimmed.startsWith('type ')) {
          continue;
        }
        names.add(trimmed.split(/\s+as\s+/)[0].trim());
      }
      byModule.set(match[3], names);
    }
  }
  if (unscannable.length > 0) {
    throw new Error(unscannable.join('\n'));
  }
  return byModule;
}

function buildRegistry(): Map<string, RegisteredDocument[]> {
  const registry = new Map<string, RegisteredDocument[]>();

  const add = (document: string, source: string): void => {
    const operationName = resolveOperationName({ query: document });
    if (!operationName) {
      throw new Error(`An anonymous GraphQL operation is exported from ${source}.`);
    }
    const normalized = normalizeDocument(document);
    const existing = registry.get(operationName) ?? [];
    if (existing.some((candidate) => candidate.normalized === normalized)) {
      return;
    }
    existing.push({ operationName, document, normalized, documentHash: sha256Hex(normalized), source });
    registry.set(operationName, existing);
  };

  for (const document of Object.values(mobileOperations)) {
    if (isOperationDocument(document)) {
      add(document, MOBILE_OPERATIONS_PATH);
    }
  }

  for (const [modulePath, names] of collectSharedImports()) {
    const namespace = SHARED_OPERATION_MODULES[modulePath];
    if (!namespace) {
      throw new Error(
        `Mobile imports from ${modulePath}, which this test does not read. Add it to SHARED_OPERATION_MODULES.`,
      );
    }
    for (const name of names) {
      const exported = namespace[name];
      if (isOperationDocument(exported)) {
        add(exported, modulePath);
      }
    }
  }

  for (const { document } of listSyncPullDocuments()) {
    add(document, '@boardsesh/offline-sync (listSyncPullDocuments)');
  }

  return registry;
}

const registry = buildRegistry();
const registeredDocuments = [...registry.values()].flat();

// ---------------------------------------------------------------------------
// The recorded set, when there is one
// ---------------------------------------------------------------------------

function readManifest(): ScreenshotFixtureManifest {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error(`Pinned screenshot fixture manifest is missing: ${MANIFEST_PATH}`);
  }
  const validation = validateScreenshotFixtureManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
  if (!validation.ok) {
    throw new Error(`${MANIFEST_PATH} is not a valid fixture manifest: ${validation.reason}`);
  }
  return validation.manifest;
}

const manifest = readManifest();

function readFixture(file: string): GraphqlFixtureFile {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8')) as GraphqlFixtureFile;
}

/** Same-set evidence as supplied by the replay server. */
const compatibilityEvidence: ReplayCompatibilityEvidence = {
  joinSessionFixtures: () =>
    manifest.graphql.filter((entry) => entry.operationName === 'JoinSession').map((entry) => readFixture(entry.file)),
  getSessionFixtures: () =>
    manifest.graphql.filter((entry) => entry.operationName === 'GetSession').map((entry) => readFixture(entry.file)),
};

// ---------------------------------------------------------------------------
// (a) Every document the app sends is a valid operation
// ---------------------------------------------------------------------------

describe('the operations mobile sends', () => {
  it('holds every document the app can send', () => {
    expect(registeredDocuments.length).toBeGreaterThanOrEqual(MINIMUM_REGISTRY_DOCUMENTS);
  });

  it('validates every document against the schema', () => {
    const failures: string[] = [];
    for (const registered of registeredDocuments) {
      let parsed: DocumentNode;
      try {
        parsed = parse(registered.document);
      } catch (parseError) {
        failures.push(
          `Mobile operation ${registered.operationName} (${registered.source}) does not parse: ${(parseError as Error).message}`,
        );
        continue;
      }
      const errors = validate(schema, parsed);
      if (errors.length === 0) {
        continue;
      }
      failures.push(
        `Mobile operation ${registered.operationName} (${registered.source}) has GraphQL validation errors:\n` +
          errors.map((error, index) => `  ${index + 1}. ${error.message}`).join('\n'),
      );
    }
    expect(failures).toEqual([]);
  });

  // Train tester builds and train OTAs query the production backend, which
  // deploys from `main`, not from `release/next`. A train PR that adds a field
  // and the query that selects it therefore ships a query production rejects
  // with GRAPHQL_VALIDATION_FAILED (#6111, the train version of #5370). The
  // `train-schema-on-main` guard step of ci.yml sets PRODUCTION_SCHEMA_SDL to
  // origin/main's committed schema.graphql; unset, this check does not run.
  // Validating the operations, not diffing the two schemas, means a schema
  // addition no client uses stays green, and a `main` that is ahead of the
  // train stays green too.
  it.runIf(process.env.PRODUCTION_SCHEMA_SDL)('validates every document against the production (main) schema', () => {
    const productionSchema = buildSchema(readFileSync(process.env.PRODUCTION_SCHEMA_SDL as string, 'utf8'));
    const failures: string[] = [];
    for (const registered of registeredDocuments) {
      const errors = validate(productionSchema, parse(registered.document));
      if (errors.length === 0) {
        continue;
      }
      failures.push(
        `Mobile operation ${registered.operationName} (${registered.source}) is rejected by origin/main's schema:\n` +
          errors.map((error, index) => `  ${index + 1}. ${error.message}`).join('\n'),
      );
    }
    expect(
      failures,
      'Production deploys from main, so tester builds of this branch would get GRAPHQL_VALIDATION_FAILED. ' +
        'Land the server half on main first, then merge main into the train.',
    ).toEqual([]);
  });

  // The native Live Activity socket (SessionWebSocketManager.swift) sends its
  // own subscription, which the registry above never sees because no JS call
  // site sends it. A train binary that selects a field main's schema lacks
  // gets a subscription error on every connect and stops updating the lock
  // screen. Only QueueState.historyCount (F3) has a native fallback (it
  // resubscribes without that line), and that fallback costs the F3 behaviour,
  // so this still holds the train to main's schema. NATIVE_IOS_QUEUE_UPDATES is
  // pinned to the Swift text by the backend's native drift guard.
  it.runIf(process.env.PRODUCTION_SCHEMA_SDL)(
    'validates the native Live Activity subscription against the production (main) schema',
    () => {
      const productionSchema = buildSchema(readFileSync(process.env.PRODUCTION_SCHEMA_SDL as string, 'utf8'));
      const errors = validate(productionSchema, parse(sharedQueueSession.NATIVE_IOS_QUEUE_UPDATES));
      expect(
        errors.map((error) => error.message),
        'Production deploys from main, so this train binary would lose its Live Activity socket. ' +
          'Land the server half on main first, then merge main into the train.',
      ).toEqual([]);
    },
  );

  it('carries every operation the store flow depends on', () => {
    const missing = REQUIRED_STORE_FLOW_OPERATIONS.filter((operationName) => !registry.has(operationName));
    expect(missing).toEqual([]);
  });

  it('registers a document contributed only by a shared *-react package', () => {
    // GetTicks is sent by @boardsesh/board-react's use-logbook.ts and is not
    // imported anywhere under packages/mobile/src or packages/mobile/app — if
    // SCAN_ROOTS ever regresses to just the two mobile roots, this is the
    // first thing to go missing.
    expect(registry.has('GetTicks')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// (b) + (c) + (d) — only once a set has been recorded
// ---------------------------------------------------------------------------

describe('the recorded screenshot fixtures', () => {
  const entries = manifest.graphql;

  it('names an operation the app still has, at the document it was recorded with', () => {
    const failures: string[] = [];
    for (const entry of entries) {
      const documents = registry.get(entry.operationName);
      if (!documents) {
        failures.push(
          `Fixture ${entry.file} records ${entry.operationName}, which the app no longer sends. ` +
            `Delete it, or re-record: ${RE_RECORD_COMMAND}`,
        );
        continue;
      }
      if (documents.some((candidate) => candidate.documentHash === entry.documentHash)) {
        continue;
      }
      if (
        documents.some((candidate) =>
          replayCompatibleFixtureResponse(candidate.document, readFixture(entry.file), compatibilityEvidence),
        )
      ) {
        continue;
      }
      failures.push(
        `Fixture ${entry.file} was recorded from a ${entry.operationName} document the app no longer sends ` +
          `(recorded ${entry.documentHash.slice(0, 12)}, current ${documents
            .map((candidate) => candidate.documentHash.slice(0, 12))
            .join(', ')}). Re-record: ${RE_RECORD_COMMAND}`,
      );
    }
    expect(failures).toEqual([]);
  });

  it('holds a recording of every document the app sends under a recorded operation name', () => {
    // Two documents may share an operation name (mobile's GetBoard and the
    // shared package's select different fields). The check above passes as
    // long as ONE of them matches, so a screen that switches to the other one
    // replays as `document-changed` with every PR check green — #6076 did
    // exactly that to GetBoard.
    const recordedHashes = new Map<string, Set<string>>();
    for (const entry of entries) {
      const hashes = recordedHashes.get(entry.operationName) ?? new Set<string>();
      hashes.add(entry.documentHash);
      recordedHashes.set(entry.operationName, hashes);
    }
    const failures: string[] = [];
    for (const [operationName, hashes] of recordedHashes) {
      for (const registered of registry.get(operationName) ?? []) {
        if (hashes.has(registered.documentHash)) {
          continue;
        }
        if (
          entries.some(
            (entry) =>
              entry.operationName === operationName &&
              replayCompatibleFixtureResponse(registered.document, readFixture(entry.file), compatibilityEvidence),
          )
        ) {
          continue;
        }
        failures.push(
          `${operationName} is recorded, but the app can also send a different ${operationName} document from ` +
            `${registered.source} (${registered.documentHash.slice(0, 12)}) that no fixture holds. Send the recorded ` +
            `document from that call site, or re-record: ${RE_RECORD_COMMAND}`,
        );
      }
    }
    expect(failures).toEqual([]);
  });

  it('recomputes each fixture file’s own hashes from its bytes', () => {
    const failures: string[] = [];
    for (const entry of entries) {
      const fixture = readFixture(entry.file);
      const documentHash = sha256Hex(normalizeDocument(fixture.query));
      const variablesHash = sha256Hex(
        canonicalJson(stripIgnoredVariablePaths(fixture.operationName, fixture.variables ?? {})),
      );
      if (documentHash !== fixture.documentHash) {
        failures.push(
          `Fixture ${entry.file} carries documentHash ${fixture.documentHash} but its own query hashes to ${documentHash} — ` +
            `the file was edited by hand. Re-record: ${RE_RECORD_COMMAND}`,
        );
      }
      if (variablesHash !== fixture.variablesHash) {
        failures.push(
          `Fixture ${entry.file} carries variablesHash ${fixture.variablesHash} but its own variables hash to ${variablesHash} — ` +
            `the file was edited by hand. Re-record: ${RE_RECORD_COMMAND}`,
        );
      }
      if (documentHash !== entry.documentHash || variablesHash !== entry.variablesHash) {
        failures.push(
          `Fixture ${entry.file} and the manifest entry for it disagree about its hashes. Re-record: ${RE_RECORD_COMMAND}`,
        );
      }
    }
    expect(failures).toEqual([]);
  });

  it('still answers every field the current document selects', () => {
    const failures: string[] = [];
    for (const entry of entries) {
      const documents = registry.get(entry.operationName);
      const fixture = readFixture(entry.file);
      const current = documents?.find(
        (candidate) =>
          candidate.documentHash === entry.documentHash ||
          replayCompatibleFixtureResponse(candidate.document, fixture, compatibilityEvidence),
      );
      if (!current) {
        continue;
      } // already reported by the document-drift check above
      const response = (replayCompatibleFixtureResponse(current.document, fixture, compatibilityEvidence)?.response ??
        fixture.response) as {
        data?: unknown;
      } | null;
      if (!response || typeof response !== 'object' || response.data === undefined) {
        continue;
      }
      const variables = (fixture.variables ?? {}) as Record<string, unknown>;
      for (const path of checkSelectionCoverage(schema, parse(current.document), response.data, variables)) {
        failures.push(
          `Fixture ${entry.file} is missing "${path}", which the current ${entry.operationName} document selects — ` +
            `the server stopped returning it, or the field was added after recording. Re-record: ${RE_RECORD_COMMAND}`,
        );
      }
    }
    expect(failures).toEqual([]);
  });

  it('covers every operation the store flow depends on', () => {
    const recorded = new Set(entries.map((entry) => entry.operationName));
    const uncovered = REQUIRED_STORE_FLOW_OPERATIONS.filter((operationName) => !recorded.has(operationName));
    expect(uncovered).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Nobody but the recording account is identifiable in the committed set
  // -------------------------------------------------------------------------
  //
  // The store flow walks PUBLIC surfaces — Discover, the "Everyone" session
  // feed, recent beta — and this set is committed to a public repo. The
  // recorder replaces every other climber before writing
  // (`pseudonymiseResponse`), but that is one default away from being off
  // (`--no-pseudonymise`) and a fixture can also be hand-edited. Of every
  // failure in this file, this is the only one a re-record cannot undo: by the
  // time it is noticed, the name is already in the public snapshot.

  /** How many offending fields one failure line names before it says "+N more". */
  const PII_OFFENDERS_SHOWN = 5;

  it('carries real identity only for the recording account and approved test accounts', () => {
    const failures: string[] = [];
    for (const entry of entries) {
      const fixture = readFixture(entry.file);
      const offenders = findUnpseudonymisedPersonFields(fixture.response, {
        ownUserId: manifest.accountUserId,
        approvedTestUserIds: manifest.approvedTestUserIds,
      });
      if (offenders.length === 0) {
        continue;
      }
      // Capped: one "Everyone" feed fixture carries 21 of these, and a failure
      // message nobody can read is a failure message nobody acts on.
      const shown = offenders.slice(0, PII_OFFENDERS_SHOWN);
      const listed =
        offenders.length > shown.length
          ? `${shown.join(', ')} (+${offenders.length - shown.length} more)`
          : shown.join(', ');
      failures.push(
        `Fixture ${entry.file} still holds a real person's data at ${listed}. Every climber but ` +
          `the recording account (${manifest.accountUserId}) and approved test accounts must be a stand-in: a display name from the ` +
          `pseudonym word space, a \`climber_<6 hex>\` handle, and a null avatar. Run ` +
          `\`vp run mobile:screenshot-fixtures-pseudonymise\` and publish the sanitized snapshot — and if this set was ` +
          `recorded with --no-pseudonymise, do not publish it at all.`,
      );
    }
    expect(failures).toEqual([]);
  });
});

describe('native smoke request coverage', () => {
  it('bundles every recorded smoke spray photo without expiring credentials', () => {
    const operations = new Set(['GetSprayWallByLayout', 'GetSprayWallRenderData', 'GetSprayWallArt']);
    const assetOrigin = 'https://screenshot-fixtures.boardsesh.invalid';
    const references: string[] = [];
    function inspect(node: unknown): void {
      if (typeof node === 'string') {
        expect(node).not.toMatch(/X-Amz-(?:Signature|Credential)|X-Goog-(?:Signature|Credential)/i);
        if (node.startsWith(assetOrigin)) {
          references.push(new URL(node).pathname);
        }
      } else if (Array.isArray(node)) {
        node.forEach(inspect);
      } else if (node && typeof node === 'object') {
        Object.values(node).forEach(inspect);
      }
    }
    for (const entry of manifest.graphql.filter((entry) => operations.has(entry.operationName))) {
      inspect(readFixture(entry.file).response);
    }
    expect(references.length).toBeGreaterThan(0);
    for (const path of references) {
      const asset = manifest.static.find((entry) => entry.path === path && entry.query === '');
      expect(asset, `Missing bundled spray image ${path}`).toBeDefined();
      expect(readFileSync(join(FIXTURES_DIR, asset!.file)).byteLength).toBe(asset!.bytes);
    }
  });

  const requests: Array<[string, Record<string, unknown>]> = [
    ...BOARD_TYPES.map((boardType): [string, Record<string, unknown>] => [
      'GetUserTicks',
      { userId: manifest.accountUserId, boardType },
    ]),
    ['GetUserAscentsFeed', { userId: manifest.accountUserId, input: { statusMode: 'attempt', limit: 50, offset: 0 } }],
    ['ResolveBoardForUuid', { boardUuid: 'dcb443be-aaea-4637-8bf8-b20cbe031192' }],
    ['RecordBoardOpened', { input: { boardUuid: 'dcb443be-aaea-4637-8bf8-b20cbe031192' } }],
    ['GetSprayWallByLayout', { layoutId: 62 }],
    ...['BoardConnection', 'BoardRecentClimbs', 'BoardPresenceStats', 'BoardRecentHistory', 'BoardLayers'].map(
      (operationName): [string, Record<string, unknown>] => [
        operationName,
        { boardId: 4, boardUuid: 'dcb443be-aaea-4637-8bf8-b20cbe031192' },
      ],
    ),
    ...['GetSprayWallArchive', 'GetSprayWallLook', 'GetSprayWallRenderData'].map(
      (operationName): [string, Record<string, unknown>] => [
        operationName,
        { uuid: 'edce28e6-9f7b-4af0-8f62-6dbd78cdd1de' },
      ],
    ),
    ['GetSprayWallArt', { uuid: 'edce28e6-9f7b-4af0-8f62-6dbd78cdd1de', version: 3 }],
    ['GetFollowingClimbAscents', { input: { boardType: 'kilter', climbUuid: 'A6E04278AE294E03AD9DD2A8E0CDE31F' } }],
  ];
  it.each(requests)('records the exact %s request made by the default navigation flow', (operationName, variables) => {
    expect(
      manifest.graphql.some((entry) => {
        if (entry.operationName !== operationName) {
          return false;
        }
        return canonicalJson(readFixture(entry.file).variables) === canonicalJson(variables);
      }),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// (d) The batched-replay table still describes the committed fixtures
// ---------------------------------------------------------------------------

/**
 * `BATCHED_OPERATIONS` is three dot paths per operation, and a wrong one fails
 * SILENTLY: replay simply never composes, every batch whose exact id list moved
 * misses, and the capture shoots error placards — the exact failure the table
 * exists to prevent. So check the paths against the fixtures they describe.
 */
describe('BATCHED_OPERATIONS', () => {
  const batchedEntries = Object.entries(BATCHED_OPERATIONS);

  it.each(batchedEntries)('%s names a document the app still sends', (operationName) => {
    expect(registry.has(operationName)).toBe(true);
  });

  it.each(batchedEntries)('%s resolves its id list and item ids in every recorded fixture', (operationName, spec) => {
    const entries = manifest.graphql.filter((entry) => entry.operationName === operationName);
    // Not a precondition to skip on: an empty list would make this vacuous, and
    // every batched operation is recorded many times over by the store flow.
    expect(entries.length).toBeGreaterThan(0);
    let fixturesThatDecomposedSomething = 0;
    for (const entry of entries) {
      const fixture = readFixture(entry.file);
      const recordedIds = batchRequestIds(spec, fixture.variables);
      expect(recordedIds, `${entry.file}: no id list at variables.${spec.idsVariablePath}`).not.toBeNull();
      const itemsById = indexBatchItemsById(spec, recordedIds ?? [], fixture.response);
      expect(itemsById, `${entry.file}: no item list at response.${spec.responseListPath}`).not.toBeNull();

      // THE LOAD-BEARING ASSERTION. `indexBatchItemsById` seeds every requested
      // id with an empty list, so a wrong `responseIdField` still produces a map
      // whose keys are exactly the requested ids — the composer would answer an
      // empty list, log a HIT, and the capture would shoot blank stats with the
      // gate green. Counting the items back out is what catches it: every
      // recorded row has to land under some id.
      const recordedItemCount = (
        (fixture.response as { data?: Record<string, unknown[]> } | undefined)?.data?.[
          spec.responseListPath.split('.').at(-1) ?? ''
        ] ?? []
      ).length;
      const decomposedItemCount = [...(itemsById?.values() ?? [])].reduce((total, rows) => total + rows.length, 0);
      expect(
        decomposedItemCount,
        `${entry.file}: ${recordedItemCount} recorded item(s) but ${decomposedItemCount} landed under an id — ` +
          `responseIdField "${spec.responseIdField}" does not name the id on these items`,
      ).toBe(recordedItemCount);
      if (decomposedItemCount > 0) {
        fixturesThatDecomposedSomething += 1;
      }

      // Nothing is invented either: the map holds only ids the recording asked
      // for, never one conjured by a missing field.
      for (const id of itemsById?.keys() ?? []) {
        expect(recordedIds, `${entry.file}: response item id "${id}" was never requested`).toContain(id);
      }
    }
    // A set where EVERY fixture decomposed to nothing would satisfy the count
    // check above vacuously (0 === 0), which is exactly what a wrong id field
    // looks like when the recorded responses are also empty.
    expect(
      fixturesThatDecomposedSomething,
      `no committed ${operationName} fixture decomposed to a non-empty list — ` +
        `responseListPath "${spec.responseListPath}" / responseIdField "${spec.responseIdField}" cannot be right`,
    ).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// (d2) A recorded runtime id list is keyed by membership
// ---------------------------------------------------------------------------

/** Every dot path in `variables` holding a non-empty list of strings, with that list. */
function collectStringListPaths(value: unknown, path: string, found: Map<string, string[]>): void {
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every((element): element is string => typeof element === 'string')) {
      found.set(path, value);
    }
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    collectStringListPaths(child, path ? `${path}.${key}` : key, found);
  }
}

/**
 * Operations legitimately recorded with different lists in one variable, as
 * `operationName -> variable path -> why`.
 *
 * The check below cannot tell an id list assembled from mounted rows from a
 * FILTER the screen sets on purpose (board types, grades, tags). A filter
 * shapes the whole response, so composing by membership would be wrong for it
 * and its exact key is the right one. Name the operation and the path here,
 * with the reason, when the check flags one. Empty today.
 */
const EXACT_KEYED_LIST_VARIABLES: Readonly<Record<string, Readonly<Record<string, string>>>> = {};

describe('recorded id lists', () => {
  /**
   * The variables shape that breaks replay without any document changing: a
   * list of ids the app assembles from whatever rows are mounted. Its exact
   * contents depend on flush timing, so an exact-variables key matches on one
   * run and misses on the next (`GetTicks` did, on every iPhone capture from
   * 2026-09-19). The recorded set shows the shape directly — one operation,
   * the same list variable, different lists — so it is checked here, on the PR
   * that pins the set, instead of by the capture that misses.
   */
  it('keys every operation recorded with varying string lists by membership', () => {
    const listsByOperationAndPath = new Map<string, Set<string>>();
    for (const entry of manifest.graphql) {
      if (Object.hasOwn(BATCHED_OPERATIONS, entry.operationName)) {
        continue;
      }
      const found = new Map<string, string[]>();
      collectStringListPaths(readFixture(entry.file).variables, '', found);
      for (const [path, list] of found) {
        if (EXACT_KEYED_LIST_VARIABLES[entry.operationName]?.[path] !== undefined) {
          continue;
        }
        const key = `${entry.operationName} variables.${path}`;
        const seen = listsByOperationAndPath.get(key) ?? new Set<string>();
        seen.add(canonicalJson(list));
        listsByOperationAndPath.set(key, seen);
      }
    }
    const failures = [...listsByOperationAndPath.entries()]
      .filter(([, lists]) => lists.size > 1)
      .map(
        ([key, lists]) =>
          `${key} was recorded with ${lists.size} different lists but is keyed by its exact variables. ` +
          'If the app builds that list from mounted rows, replay will ask for a list nobody recorded: add the ' +
          'operation to BATCHED_OPERATIONS in scripts/lib/screenshot-fixtures.ts. If the list is a filter the ' +
          'screen sets on purpose, name it in EXACT_KEYED_LIST_VARIABLES in this file, with the reason.',
      );
    expect(failures).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// (d3) Every query is recorded, answered by a default, or declared unsent
// ---------------------------------------------------------------------------

/** `query`, `mutation` or `subscription`, read off the parsed document. */
function operationKind(document: string): string {
  const definition = parse(document).definitions.find((candidate) => candidate.kind === Kind.OPERATION_DEFINITION);
  if (!definition || definition.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error('A registered document holds no operation definition.');
  }
  return definition.operation;
}

const registeredQueryNames = [...registry.entries()]
  .filter(([, documents]) => documents.some((registered) => operationKind(registered.document) === 'query'))
  .map(([operationName]) => operationName);

/**
 * The PR-time half of the replay miss gate.
 *
 * A replay capture fails on any query the pinned set cannot answer, but it runs
 * on a simulator after a native deploy — days after the PR that added the
 * query. Nothing static knows which screen sends which query (a hook three
 * imports away from a visited route is as live as one inside it), so this does
 * the cheapest sound thing instead: every query the app can send has to be in
 * exactly one of three places, and adding a query is what forces the choice.
 *
 *  - RECORDED: the pinned set holds a fixture for it.
 *  - DEFAULTED: `REPLAY_DEFAULT_RESPONSES` declares its answer.
 *  - UNSENT: `QUERIES_NO_CAPTURE_SENDS` says no captured screen sends it.
 *
 * Mutations and subscriptions are out of scope: a capture taps almost nothing,
 * and passive subscriptions have their own rule in the replay backend.
 */
describe('queries the capture flows can reach', () => {
  const recorded = new Set(manifest.graphql.map((entry) => entry.operationName));
  const defaulted = new Set(Object.keys(REPLAY_DEFAULT_RESPONSES));
  const declaredUnsent = new Set<string>(QUERIES_NO_CAPTURE_SENDS);

  it('keeps Aurora grade reads unsent only while recorded wall feeds contain no Aurora displays', () => {
    const wallFeeds = new Set([
      'BoardRecentHistory',
      'BoardRecentClimbs',
      'BoardNowPlaying',
      'BoardHistory',
      'BoardHistoryPage',
    ]);
    const recordedWallFeeds = manifest.graphql.filter((entry) => wallFeeds.has(entry.operationName));
    expect(recordedWallFeeds.length).toBeGreaterThan(0);
    const containsAuroraDisplay = (input: unknown): boolean => {
      if (Array.isArray(input)) {
        return input.some(containsAuroraDisplay);
      }
      if (!input || typeof input !== 'object') {
        return false;
      }
      const record = input as Record<string, unknown>;
      return record.source === 'aurora' || Object.values(record).some(containsAuroraDisplay);
    };
    expect(recordedWallFeeds.filter((entry) => containsAuroraDisplay(readFixture(entry.file).response))).toEqual([]);
  });

  it('places every query the app can send', () => {
    const unplaced = registeredQueryNames
      .filter((name) => !recorded.has(name) && !defaulted.has(name) && !declaredUnsent.has(name))
      .sort();
    expect(
      unplaced,
      'These queries are new to the screenshot capture. For each one, decide: does a screen the capture flows visit ' +
        '(packages/mobile/.maestro) send it? If NOT, add it to QUERIES_NO_CAPTURE_SENDS in ' +
        'screenshot-unsent-queries.ts. If it DOES and its answer for the screenshots account never depends on ' +
        'recorded data, add it to REPLAY_DEFAULT_RESPONSES in scripts/lib/screenshot-fixtures.ts. Otherwise the set ' +
        'needs it recorded — see "When to re-record" in docs/qa/mobile-screenshot-fixtures.md.',
    ).toEqual([]);
  });

  it('keeps the unsent list to queries that are still unrecorded and still sent by the app', () => {
    const stale = QUERIES_NO_CAPTURE_SENDS.filter(
      (name) => !registeredQueryNames.includes(name) || recorded.has(name) || defaulted.has(name),
    );
    expect(
      stale,
      'Remove these from QUERIES_NO_CAPTURE_SENDS: the app no longer sends them as a query, or they are now recorded or defaulted.',
    ).toEqual([]);
    expect([...QUERIES_NO_CAPTURE_SENDS]).toEqual([...declaredUnsent].sort());
  });

  it.each(Object.entries(REPLAY_DEFAULT_RESPONSES))(
    'the replay default for %s answers the current document and no fixture shadows it',
    (operationName, replayDefault) => {
      const documents = registry.get(operationName) ?? [];
      expect(documents.length, `${operationName} is not an operation the app sends`).toBeGreaterThan(0);
      // The backend only falls back to a default when the set holds nothing for
      // the operation, so a recorded one makes the entry dead.
      expect(recorded.has(operationName), `${operationName} is recorded; delete its replay default`).toBe(false);
      for (const registered of documents) {
        expect(operationKind(registered.document)).toBe('query');
        const response = replayDefault.response as { data?: unknown };
        expect(response.data).toBeDefined();
        expect(checkSelectionCoverage(schema, parse(registered.document), response.data, {})).toEqual([]);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// The walker's own tests
// ---------------------------------------------------------------------------

const WALKER_SCHEMA = buildSchema(`
  interface Node { id: ID! }
  type Board implements Node { id: ID!, name: String!, angle: Int }
  type Climb implements Node { id: ID!, name: String!, setter: Setter, boards: [Board!]! }
  type Setter { id: ID!, username: String! }
  type Query { climb: Climb, climbs: [Climb!]! }
`);

function coverage(document: string, data: unknown, variables: Record<string, unknown> = {}): string[] {
  return checkSelectionCoverage(WALKER_SCHEMA, parse(document), data, variables);
}

describe('checkSelectionCoverage', () => {
  it('passes a response that answers the whole selection', () => {
    expect(coverage('query C { climb { id name } }', { climb: { id: '1', name: 'Bunker' } })).toEqual([]);
  });

  it('reports a field the response dropped', () => {
    expect(coverage('query C { climb { id name } }', { climb: { id: '1' } })).toEqual(['climb.name']);
  });

  it('keys on the alias, not the field name', () => {
    expect(coverage('query C { climb { title: name } }', { climb: { name: 'Bunker' } })).toEqual(['climb.title']);
    expect(coverage('query C { climb { title: name } }', { climb: { title: 'Bunker' } })).toEqual([]);
  });

  it('treats a null parent as a complete answer', () => {
    expect(coverage('query C { climb { id name setter { username } } }', { climb: null })).toEqual([]);
    expect(coverage('query C { climb { setter { username } } }', { climb: { setter: null } })).toEqual([]);
  });

  it('walks into every list element and names the index', () => {
    const data = { climbs: [{ id: '1', name: 'Bunker' }, { id: '2' }] };
    expect(coverage('query C { climbs { id name } }', data)).toEqual(['climbs[1].name']);
  });

  it('ignores a selection the fixture’s variables skipped', () => {
    const document = 'query C($hide: Boolean!) { climb { id name @skip(if: $hide) } }';
    expect(coverage(document, { climb: { id: '1' } }, { hide: true })).toEqual([]);
    expect(coverage(document, { climb: { id: '1' } }, { hide: false })).toEqual(['climb.name']);
  });

  it('ignores a selection the fixture’s variables excluded', () => {
    const document = 'query C($withName: Boolean!) { climb { id name @include(if: $withName) } }';
    expect(coverage(document, { climb: { id: '1' } }, { withName: false })).toEqual([]);
    expect(coverage(document, { climb: { id: '1' } }, { withName: true })).toEqual(['climb.name']);
  });

  it('applies an inline fragment when __typename matches, and skips it otherwise', () => {
    const document = 'query C { climb { id ... on Climb { name } } }';
    expect(coverage(document, { climb: { id: '1', __typename: 'Climb' } })).toEqual(['climb.name']);
    expect(coverage(document, { climb: { id: '1', __typename: 'Board' } })).toEqual([]);
    // No __typename in the recorded body: nothing to match on, so the fragment
    // is optional rather than guessed at.
    expect(coverage(document, { climb: { id: '1' } })).toEqual([]);
  });

  it('applies an interface fragment to a concrete implementing type', () => {
    const document = 'query C { climb { ... on Node { id } } }';
    expect(coverage(document, { climb: { __typename: 'Climb' } })).toEqual(['climb.id']);
  });

  it('reports every selected field when a scalar came back where an object was selected', () => {
    expect(coverage('query C { climb { id name } }', { climb: 'oops' })).toEqual(['climb.id', 'climb.name']);
  });
});

// ---------------------------------------------------------------------------
// The import-discovery guard's own tests
// ---------------------------------------------------------------------------

describe('findUnscannableSharedOperationImports', () => {
  it('flags a namespace import', () => {
    const problems = findUnscannableSharedOperationImports(
      `import * as sharedOperations from '@boardsesh/graphql/operations';`,
      'some-file.ts',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('some-file.ts');
    expect(problems[0]).toContain('namespace import');
  });

  it('flags a default import', () => {
    const problems = findUnscannableSharedOperationImports(
      `import sharedOperations from '@boardsesh/graphql/operations/boards';`,
      'some-file.ts',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('default import');
  });

  it('flags a default import combined with a named import', () => {
    const problems = findUnscannableSharedOperationImports(
      `import sharedDefault, { GetProfile } from '@boardsesh/graphql/operations';`,
      'some-file.ts',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('default import');
  });

  it('flags a re-export', () => {
    const problems = findUnscannableSharedOperationImports(
      `export { GetProfile } from '@boardsesh/graphql/operations';`,
      'some-file.ts',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('re-export');
  });

  it('accepts a named import — the only form the registry scans', () => {
    expect(
      findUnscannableSharedOperationImports(
        `import { GetProfile } from '@boardsesh/graphql/operations';`,
        'some-file.ts',
      ),
    ).toEqual([]);
  });

  it('accepts a type-only namespace or default import — it carries no document', () => {
    const source = [
      `import type * as SharedTypes from '@boardsesh/graphql/operations';`,
      `import type SharedDefault from '@boardsesh/graphql/operations';`,
    ].join('\n');
    expect(findUnscannableSharedOperationImports(source, 'some-file.ts')).toEqual([]);
  });

  it('ignores imports from modules outside the shared operations package', () => {
    expect(findUnscannableSharedOperationImports(`import * as React from 'react';`, 'some-file.ts')).toEqual([]);
  });
});

describe('unreleased Strava screenshot rollout adapter', () => {
  const oldQuery =
    'query GetIntegrations { integrations { provider connected externalAccountName autoSyncEnabled status lastSyncAt lastError } }';
  const request = oldQuery.replace('connected', 'connected available unavailableReason');
  const disconnected = {
    provider: 'STRAVA',
    connected: false,
    externalAccountName: null,
    autoSyncEnabled: true,
    status: null,
    lastSyncAt: null,
    lastError: null,
  };
  function fixture(account: Record<string, unknown>): GraphqlFixtureFile {
    return {
      operationName: 'GetIntegrations',
      query: oldQuery,
      response: { data: { integrations: [account] } },
    } as GraphqlFixtureFile;
  }
  it('adds only a test rollout default and leaves recorded bytes untouched', () => {
    const recorded = fixture(disconnected);
    const before = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(request, recorded)).toMatchObject({
      response: { data: { integrations: [{ available: false, unavailableReason: 'not_enabled' }] } },
    });
    expect(JSON.stringify(recorded)).toBe(before);
  });
  it('does not manufacture availability for connected or changed recordings', () => {
    expect(replayCompatibleFixtureResponse(request, fixture({ ...disconnected, connected: true }))).toBeNull();
    expect(
      replayCompatibleFixtureResponse(request.replace('status', 'status mystery'), fixture(disconnected)),
    ).toBeNull();
  });
});
