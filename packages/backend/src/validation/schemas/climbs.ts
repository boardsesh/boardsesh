import { z } from 'zod';
import { MAX_DIODES_PER_LAYER, MAX_OCCUPIED_PLACEMENTS } from '@boardsesh/board-layers';
import { isReleasedQuantumConfig, QUANTUM_RELEASED_LAYOUT_IDS } from '@boardsesh/board-constants/quantum';
import { isBoardConfigReleased } from '@boardsesh/board-config/visibility';
import { CONFIDENCE, MAX_SEARCH_PAGE } from '@boardsesh/db/queries/constants';

import { CLIMB_CHARACTERISTICS, TOGGLEABLE_CLIMB_CHARACTERISTICS } from '@boardsesh/shared-schema';
import { ClimbUuidSchema, ExternalUUIDSchema, BoardNameSchema, UUIDSchema } from './primitives';
import { BOARD_ANGLE_VALIDATION_MESSAGE, isBoardAngleSupported } from './board-angles';

type ConfidenceTier = (typeof CONFIDENCE)[keyof typeof CONFIDENCE];

// Cap holdsFilter entries: each ANY entry becomes a LIKE scan over board_climbs.frames
// (no trigram index there), so an unbounded record is a cheap amplification vector on
// an anonymous endpoint. 300 is far above the number of holds anyone taps by hand —
// though no longer above every board's hold count, since a Woods 12x12 has 894.
const MAX_HOLD_FILTER_ENTRIES = 300;

/** One transport batch for primary-backed live climb-stat reconciliation. */
export const ClimbStatsForClimbsUuidsSchema = z.array(ExternalUUIDSchema).min(1).max(50);

/**
 * Climb validation schema (simplified for input)
 */
export const ClimbInputSchema = z.object({
  uuid: ExternalUUIDSchema,
  // Board the climb belongs to. Round-tripped through the queue so a connected
  // board can skip a climb set for a different board/layout. Nullish: older
  // clients and pre-metadata queue items omit it.
  boardType: z.string().max(50).nullish(),
  layoutId: z.number().int().positive().nullish(),
  setter_username: z
    .string()
    .max(100)
    .nullish()
    .transform((v) => v ?? ''),
  // Boardsesh user ID of the climb owner. Nullable for Aurora-synced climbs
  // that pre-date Boardsesh accounts.
  userId: z.string().max(100).nullish(),
  name: z
    .string()
    .max(200)
    .nullish()
    .transform((v) => v ?? ''),
  description: z
    .string()
    .max(2000)
    .nullish()
    .transform((v) => v ?? ''),
  frames: z
    .string()
    .max(10000)
    .nullish()
    .transform((v) => v ?? ''),
  // Controller-native route identity. QuantumBoard uses this UUID for BLE
  // activation while Boardsesh keeps its own UUID as the catalogue identity.
  // Nullish preserves queue compatibility with existing board types and older
  // clients. ExternalUUIDSchema is intentionally tolerant for upstream IDs.
  controllerRouteUuid: ExternalUUIDSchema.nullish(),
  // Live board angle; Aurora supports negative tilt. ClimbInputSchema is only
  // consumed by the presence/queue climb payload (ClimbQueueItemSchema,
  // ReportBoardClimbInputSchema) — catalogue-write schemas (SaveClimbInputSchema,
  // UpdateClimbInputSchema, SaveMoonBoardClimbInputSchema) define their own
  // angle bound independently and stay strict.
  angle: z.number().min(-90).max(90),
  ascensionist_count: z
    .number()
    .min(0)
    .nullish()
    .transform((v) => v ?? 0),
  difficulty: z
    .string()
    .max(50)
    .nullish()
    .transform((v) => v ?? ''),
  quality_average: z
    .string()
    .max(20)
    .nullish()
    .transform((v) => v ?? ''),
  // getClimbStars now emits 0-5, but keep the upper bound at 15 so queue items
  // persisted (IndexedDB) or in flight from before that change — which carry the
  // old 0-15 stars — still validate and sync instead of being rejected.
  stars: z
    .number()
    .min(0)
    .max(15)
    .nullish()
    .transform((v) => v ?? 0),
  difficulty_error: z
    .string()
    .max(50)
    .nullish()
    .transform((v) => v ?? ''),
  mirrored: z.boolean().nullish(),
  benchmark_difficulty: z.string().max(50).nullish(),
  // `is_no_match` / `characteristics` must be declared here (`Climb.is_no_match`
  // reads `is_no_match` back when a queued stub has neither characteristics nor
  // description, #6681): `z.object()` STRIPS undeclared keys, and `setQueue`
  // / `joinSession` persist the PARSED item (unlike the single-item mutations,
  // which discard the parse result and store the GraphQL-coerced input). Both
  // fields ride every client's selection set already, so omitting them here made
  // a full-queue sync silently erase the no-match / method badge the client had
  // just sent — the same drift class as #3927, from the server side.
  is_no_match: z.boolean().nullish(),
  // Deliberately NOT `z.enum(CLIMB_CHARACTERISTICS)`. `parseArrayTolerant` drops
  // the WHOLE queue item when its schema fails, so enum-validating here would let
  // a newer client's unknown characteristic silently delete a queue slot for
  // everyone — exactly the failure mode #3857 fixed for `uuid`. Bounded plain
  // strings give the memory-exhaustion guard without that footgun.
  characteristics: z.array(z.string().max(50)).max(20).nullish(),
  // Whether this climb is still an unpublished draft. Round-trips through
  // the queue so peers can gate the Edit affordance locally.
  is_draft: z.boolean().nullish(),
  // ISO timestamp of first publish; used by clients to enforce the 24h
  // post-publish edit window without a second round-trip (catalogue boards
  // only; a spray climb has no window).
  published_at: z.string().max(100).nullish(),
  userAscents: z.number().min(0).nullish(),
  userAttempts: z.number().min(0).nullish(),
  // Round-trip multi-frame metadata so peers don't have to refetch /climb.
  framesCount: z.number().int().min(1).nullish(),
  framesPace: z.number().int().min(0).nullish(),
  // Boardsesh grade + confidence tier, round-tripped through the queue so peers
  // render the grade without a per-climb refetch. Nullish: older clients and
  // pre-grade queue items omit them.
  boardseshDifficulty: z.number().nullish(),
  // Source of truth for the tier set: CONFIDENCE / ConfidenceTier in
  // packages/db/src/queries/grade-model/constants.ts.
  boardseshConfidence: z.enum(Object.values(CONFIDENCE) as [ConfidenceTier, ...ConfidenceTier[]]).nullish(),
  // The sizes the climb fits on, round-tripped through the queue so a peer on a
  // different-sized wall keeps the one signal that separates Woods' two boards
  // (their hold ids overlap as different holds). Bounded: a board type has a
  // handful of product sizes, never dozens.
  compatibleSizeIds: z.array(z.number().int()).max(50).nullish(),
  // Additive server-first field; old queue items omit it. Preserve known-empty
  // separately from unknown while bounding client-supplied metadata.
  requiredSetIds: z.array(z.number().int()).max(50).nullish(),
  // How many of this climb's holds a spray-wall reset has taken off. Round-trips
  // through the queue because a broken climb is still queueable and still
  // playable, and the peer showing it has to be able to say why the board is
  // drawing fewer holds than the setter painted. Null on every catalogue board.
  missingHoldCount: z.number().int().min(0).nullish(),
  // `board_climbs.revision_number` as the queueing client read it (#6023).
  // Round-trips through the queue so the peer who logs a queued climb can say
  // which revision was on the wall, without a refetch. Null from a client that
  // predates the field. `.catch(null)`: `parseArrayTolerant` drops the whole
  // queue slot on a schema failure, and a bad revision is no reason to lose a
  // climb from everyone's queue.
  revisionNumber: z.number().int().positive().nullish().catch(null),
});

/**
 * Queue item user validation schema
 */
export const QueueItemUserSchema = z.object({
  id: z.string().max(100),
  username: z.string().max(100),
  avatarUrl: z.string().max(500).nullish(),
});

/**
 * ClimbQueueItem validation schema
 */
export const ClimbQueueItemSchema = z.object({
  // Opaque client-minted queue-slot id — NOT an Aurora climb uuid (that's
  // climb.uuid below). Only needs to be unique and bounded, so it uses the
  // same lenient ExternalUUIDSchema as climb.uuid rather than strict RFC-4122
  // parsing. Historical/peer-synced queue items (and the transient
  // `playlist-peek:<uuid>` id minted client-side, see @boardsesh/queue's
  // playlist-suggestions.ts) are not always dash-formatted v4 uuids — strict
  // parsing here rejected the WHOLE queue on `setQueue` for one such item
  // (issue #3857), the same class of bug PR #419 already fixed for
  // `climb.uuid` above. RFC-strictness bought no safety: the reducer and this
  // schema only ever compare the field with `===`, never parse it.
  uuid: ExternalUUIDSchema,
  climb: ClimbInputSchema,
  addedBy: z.string().max(100).nullish(),
  addedByUser: QueueItemUserSchema.nullish(),
  tickedBy: z.array(z.string()).max(100).nullish(),
  suggested: z.boolean().nullish(),
});

/**
 * Climb search input validation schema
 */
export const ClimbSearchInputSchema = z
  .object({
    onlyFollowedAuthors: z.boolean().optional(),
    boardName: BoardNameSchema,
    layoutId: z.number().int().positive('Layout ID must be positive'),
    sizeId: z.number().int().positive('Size ID must be positive'),
    setIds: z.string().min(1, 'Set IDs cannot be empty'),
    angle: z.number().int(),
    // Spray only, and a CAPABILITY rather than a filter: it never reaches the search
    // predicate, only the read gate (`sprayLayoutIsReadableWithCapability`).
    sprayWallUuid: UUIDSchema.optional(),
    page: z.number().int().min(0).max(MAX_SEARCH_PAGE, 'Page number too large').optional(),
    pageSize: z.number().int().min(1).max(100, 'Page size cannot exceed 100').optional(),
    gradeAccuracy: z.string().optional(),
    minGrade: z.number().int().optional(),
    maxGrade: z.number().int().optional(),
    minAscents: z.number().int().min(0).optional(),
    minRating: z.number().min(0).max(5).optional(),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    // Seed for the 'random' sort. Digits only (newSortSeed emits an integer string)
    // and bounded, so it can't bloat the md5 salt or carry anything unexpected.
    sortSeed: z.string().max(32).regex(/^\d+$/).optional(),
    name: z.string().max(200).optional(),
    setter: z.array(z.string().max(100)).optional(),
    setterId: z.number().int().optional(),
    onlyBenchmarks: z.boolean().optional(),
    onlyTallClimbs: z.boolean().optional(),
    onlyWideClimbs: z.boolean().optional(),
    onlyWithBetaVideos: z.boolean().optional(),
    // Per-hold map of type→mode filters. Each hold can carry filters for
    // multiple types (e.g. STARTING:include + FOOT:exclude). ANY means "hold
    // present in any state" (the wildcard, was the legacy `ANY`/`NOT` value).
    // Uses an explicit z.object instead of nested z.record because Zod 4's
    // two-arg z.record(keyEnum, valueEnum) emits one "expected include|exclude"
    // error per outer key when the inner record uses an enum key — the explicit
    // object form sidesteps that and is clearer about which keys are allowed.
    holdsFilter: z
      .record(
        z.string(),
        z
          .object({
            STARTING: z.enum(['include', 'exclude']).optional(),
            HAND: z.enum(['include', 'exclude']).optional(),
            FINISH: z.enum(['include', 'exclude']).optional(),
            FOOT: z.enum(['include', 'exclude']).optional(),
            ANY: z.enum(['include', 'exclude']).optional(),
          })
          .strict(),
      )
      .refine((holds) => Object.keys(holds).length <= MAX_HOLD_FILTER_ENTRIES, {
        message: 'Too many hold filters',
      })
      .optional(),
    hideAttempted: z.boolean().optional(),
    hideCompleted: z.boolean().optional(),
    showOnlyAttempted: z.boolean().optional(),
    showOnlyCompleted: z.boolean().optional(),
    // 1-5 matches the boardsesh_ticks_quality_range CHECK. 0 is accepted and
    // means "no minimum" (mapSearchInputToParams collapses it), mirroring the
    // community minRating whose default is 0 — a client sending the default
    // must not 400 the whole search.
    minUserRating: z.number().int().min(0).max(5).optional(),
    onlyRatedByMe: z.boolean().optional(),
    // Personal grades (#4828). Auth-gated the same way the other personal filters
    // are — USER_SPECIFIC_SEARCH_PARAMS lists it, so an anonymous caller sending
    // it gets no userId and the search falls back to the crowd's grade rather
    // than erroring.
    useMyGrades: z.boolean().optional(),
    onlyDrafts: z.boolean().optional(),
    draftScope: z.enum(['OWN', 'WALL']).optional(),
    // Only climbs the caller has hearted on this board, at any angle. Signed out,
    // the resolver returns an empty page rather than the unfiltered list.
    onlyFavorited: z.boolean().optional(),
    projectsOnly: z.boolean().optional(),
    // Spray-wall hold integrity. No `.default()` — ANY and an omitted value are the
    // same thing (no predicate), and a default here would apply for real, since
    // searchClimbs uses this schema's parsed return.
    holdIntegrity: z.enum(['ANY', 'INTACT', 'BROKEN']).optional(),
    crossAngleStats: z.boolean().optional(),
    // No default: omitted means UPSTREAM, and mapSearchInputToParams collapses an
    // explicit UPSTREAM to undefined so the search-cache key does not change.
    gradeSource: z.enum(['UPSTREAM', 'BOARDSESH']).optional(),
    // No default here on purpose: omitted means "no climb-type constraint"
    // (both boulders and routes match), not "boulders-only". searchClimbs (see
    // packages/backend/src/graphql/resolvers/climbs/queries.ts) now uses the
    // parsed/defaulted return of validateInput(ClimbSearchInputSchema, ...),
    // so a `.default()` here would actually apply — a boulders-only default
    // would silently narrow every caller that omits these fields, and
    // @boardsesh/climb-filters' toClimbSearchInput relies on the both-off case
    // staying undefined (hardened by #2636, which closed #3975's original
    // symptom by always sending explicit values for the "All" case). If a
    // future change wants a real default, audit every caller of
    // toClimbSearchInput first, not just the web client.
    boulders: z.boolean().optional(),
    routes: z.boolean().optional(),
    // Every confirmed layer on the wall, each at its board's per-layer light cap.
    occupiedPlacementIds: z.array(z.number().int().min(0)).max(MAX_OCCUPIED_PLACEMENTS).optional(),
    maxOccupiedOverlap: z.union([z.literal(0), z.literal(1)]).optional(),
    zoneBox: z
      .object({
        edgeLeft: z.number().int(),
        edgeRight: z.number().int(),
        edgeBottom: z.number().int(),
        edgeTop: z.number().int(),
      })
      .refine((box) => box.edgeRight > box.edgeLeft && box.edgeTop > box.edgeBottom, {
        message: 'zoneBox edges must form a non-empty box (right > left, top > bottom)',
      })
      .optional(),
    zoneMode: z.enum(['allHolds', 'anyHold']).optional(),
  })
  .refine((input) => input.draftScope !== 'WALL' || input.boardName === 'spray', {
    message: 'Wall draft scope is only supported for spray walls',
    path: ['draftScope'],
  })
  .refine((input) => isBoardConfigReleased(input.boardName, { layoutId: input.layoutId, sizeId: input.sizeId }), {
    // Quantum is the only board with a release rule; make this text generic when a second board gets one.
    message: 'Unknown Quantum Board layout or size',
    path: ['sizeId'],
  });

// Only the freely-toggleable characteristics (no_kickboard, campus) are settable
// through the SaveClimbInput/UpdateClimbInput `characteristics` field — no_match
// is derived from `description` (see the resolver), and MoonBoard method tokens
// are creation-time-only via SaveMoonBoardClimbInput.
// .nullable(): the GraphQL field is a nullable list, and clients (mobile's
// buildToggleableCharacteristics) send explicit `null` when both toggles are off —
// `.optional()` alone rejects that literal null and 400s every ordinary
// save/update, not just ones touching these two characteristics.
// .refine: a client can only mean one thing by repeating a token twice, and
// `withCharacteristic` is idempotent either way, but rejecting the duplicate
// up front is cheaper to reason about than silently tolerating malformed input.
const ToggleableCharacteristicsSchema = z
  .array(z.enum([...TOGGLEABLE_CLIMB_CHARACTERISTICS]))
  .max(TOGGLEABLE_CLIMB_CHARACTERISTICS.length)
  .refine((tokens) => new Set(tokens).size === tokens.length, {
    message: 'characteristics must not contain duplicate tokens',
  })
  .optional()
  .nullable();

// `no_match` and `any_feet` are sent as their own booleans rather than through
// `characteristics`, and both are three-valued on the wire: `true` / `false` /
// absent-or-null. The third state is what keeps an old client — which has never
// heard of these fields — from clearing a flag on every save it makes. On create
// null means "off"; on update it means "leave the row alone". Nullable for the
// same reason as ToggleableCharacteristicsSchema: clients send explicit null.
const RuleFlagSchema = z.boolean().optional().nullable();

const QUANTUM_CANONICAL_PLACEMENT_ID_MIN = 1_000_000;
const QUANTUM_CANONICAL_PLACEMENT_ID_MAX = 5_999_999;

export function isQuantumLayoutId(layoutId: number): boolean {
  return QUANTUM_RELEASED_LAYOUT_IDS.includes(layoutId);
}

/** Strictly decode the single-frame Quantum format accepted by create/edit.
 * Invalid role codes, duplicate placements, multiple frames, and partial
 * regex matches all fail closed. */
export function parseQuantumClimbPlacementIds(frames: string): number[] | null {
  const placementIds: number[] = [];
  const seenPlacementIds = new Set<number>();
  const tokenPattern = /p(\d+)r(12|13|14)/g;
  let consumedCharacters = 0;
  let token: RegExpExecArray | null;
  while ((token = tokenPattern.exec(frames)) !== null) {
    if (token.index !== consumedCharacters) {
      return null;
    }
    consumedCharacters = tokenPattern.lastIndex;
    const placementId = Number(token[1]);
    if (
      !Number.isSafeInteger(placementId) ||
      placementId < QUANTUM_CANONICAL_PLACEMENT_ID_MIN ||
      placementId > QUANTUM_CANONICAL_PLACEMENT_ID_MAX ||
      seenPlacementIds.has(placementId)
    ) {
      return null;
    }
    seenPlacementIds.add(placementId);
    placementIds.push(placementId);
    if (placementIds.length > MAX_DIODES_PER_LAYER) {
      return null;
    }
  }
  return consumedCharacters === frames.length && placementIds.length > 0 ? placementIds : null;
}

function addQuantumFrameIssues(
  input: { boardType: string; frames?: string; framesCount?: number },
  context: z.RefinementCtx,
): void {
  if (input.boardType !== 'quantum') {
    return;
  }
  if (input.framesCount !== undefined && input.framesCount !== 1) {
    context.addIssue({ code: 'custom', path: ['framesCount'], message: 'Quantum climbs require exactly one frame' });
  }
  if (input.frames !== undefined && parseQuantumClimbPlacementIds(input.frames) === null) {
    context.addIssue({
      code: 'custom',
      path: ['frames'],
      message: `Quantum climbs require 1 to ${MAX_DIODES_PER_LAYER} unique canonical placement IDs (${QUANTUM_CANONICAL_PLACEMENT_ID_MIN}-${QUANTUM_CANONICAL_PLACEMENT_ID_MAX}) with role codes 12, 13, or 14`,
    });
  }
}

// Physical board size. Only Woods requires it (and only at creation) — the
// resolver enforces that, because "which boards care" is a board-capability
// question, not a shape question.
const ClimbSizeIdSchema = z.number().int().positive('Size ID must be positive').optional().nullable();

// Deprecated: a climb has no audience, and the GraphQL field is kept, ignored,
// only so installed builds that still send it are not rejected. Read here for
// one thing. A climber on such a build, or with a publish queued offline before
// the update, picked "Only me" or "Followers" a moment ago; publishing that
// climb to everyone would silently widen what they chose. The nearest thing
// that still exists is a draft (owner-only), so a restricted audience saves the
// climb as a draft, and they publish it from the new app when they are ready.
// The field is dropped from the parsed input either way.
const DeprecatedClimbPrivacySchema = z.object({ audience: z.string() }).loose().optional().nullable();

function asksForRestrictedAudience(privacy: { audience: string } | null | undefined): boolean {
  return privacy?.audience === 'only_me' || privacy?.audience === 'followers';
}

export const SaveClimbInputSchema = z
  .object({
    uuid: z
      .string()
      .regex(/^[0-9A-F]{32}$/, 'Client climb UUID must be 32 uppercase hexadecimal characters')
      .nullish(),
    boardType: BoardNameSchema,
    layoutId: z.number().int().positive('Layout ID must be positive'),
    name: z.string().min(1).max(200),
    description: z.string().max(2000).optional().default(''),
    isDraft: z.boolean(),
    frames: z.string().min(1).max(10000),
    framesCount: z.number().int().min(1).optional(),
    // Upper bound so a client bug can't publish a route that sits on one frame
    // for hours. 60s is both the slowest pace the authoring control offers and
    // the slowest one the synced Aurora catalogue actually holds, so it rejects
    // nonsense without truncating a deliberate endurance route. 0 stays legal:
    // it means "use the default".
    framesPace: z.number().int().min(0).max(60_000).optional(),
    angle: z.number().int().min(-5).max(90),
    characteristics: ToggleableCharacteristicsSchema,
    noMatch: RuleFlagSchema,
    anyFeet: RuleFlagSchema,
    sizeId: ClimbSizeIdSchema,
    // The setter's own grade, mirroring SaveMoonBoardClimbInputSchema. Older apps
    // send it on a spray wall, where it seeds a provisional grade the first graded
    // send replaces (#5971); current apps leave it out. Ignored on every other
    // board, where the grade comes from ticks or the Aurora sync.
    userGrade: z.string().max(20).optional(),
    // The spray wall's uuid, as an unlisted wall's share link carries it. Only
    // consulted for `boardType: 'spray'`, and only for a caller who is neither the
    // owner nor a gym member — the `layoutId` above comes out of a sequence, so it
    // is not a secret and cannot authorize a write on its own. Validated as a uuid
    // here and matched against the wall in the resolver, which is where the wall
    // data lives.
    sprayWallUuid: UUIDSchema.optional(),
    // The spray climb this one was remixed from. Shape only here: whether the
    // parent exists, is on the SAME wall, and is visible to the caller are all
    // wall questions, answered in the resolver where the wall data lives.
    // `ClimbUuidSchema`, not `UUIDSchema`: a climb uuid is Aurora's 32-hex form,
    // not an RFC-4122 one, and every Boardsesh-authored climb follows it.
    remixOfClimbUuid: ClimbUuidSchema.optional(),
    privacy: DeprecatedClimbPrivacySchema,
  })
  .superRefine((input, context) => {
    addQuantumFrameIssues(input, context);
    if (input.boardType === 'quantum') {
      if (!isQuantumLayoutId(input.layoutId)) {
        context.addIssue({ code: 'custom', path: ['layoutId'], message: 'Unknown Quantum Board layout' });
      } else if (input.sizeId != null && !isReleasedQuantumConfig(input.layoutId, input.sizeId)) {
        context.addIssue({ code: 'custom', path: ['sizeId'], message: 'Unknown Quantum Board size for this layout' });
      }
    }
  })
  .refine((input) => isBoardAngleSupported(input.boardType, input.angle), {
    message: BOARD_ANGLE_VALIDATION_MESSAGE,
    path: ['angle'],
  })
  .transform(({ privacy, ...climb }) => ({ ...climb, isDraft: climb.isDraft || asksForRestrictedAudience(privacy) }));

export const UpdateClimbInputSchema = z
  .object({
    clientMutationId: UUIDSchema.nullish(),
    uuid: z.string().min(1).max(100),
    boardType: BoardNameSchema,
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    frames: z.string().min(1).max(10000).optional(),
    angle: z.number().int().min(-5).max(90).optional(),
    isDraft: z.boolean().optional(),
    framesCount: z.number().int().min(1).optional(),
    // Upper bound so a client bug can't publish a route that sits on one frame
    // for hours. 60s is both the slowest pace the authoring control offers and
    // the slowest one the synced Aurora catalogue actually holds, so it rejects
    // nonsense without truncating a deliberate endurance route. 0 stays legal:
    // it means "use the default".
    framesPace: z.number().int().min(0).max(60_000).optional(),
    characteristics: ToggleableCharacteristicsSchema,
    noMatch: RuleFlagSchema,
    anyFeet: RuleFlagSchema,
    sizeId: ClimbSizeIdSchema,
    // Needed to publish a spray DRAFT that was created without a grade. The
    // resolver accepts a grade from here OR from the stats row saveClimb seeded,
    // so a client that already supplied one at creation need not repeat it.
    userGrade: z.string().max(20).optional(),
    // See SaveClimbInputSchema: the share-link capability for an unlisted spray
    // wall. An edit needs it for the same reason a create does — the wall is
    // resolved from the stored climb's `layoutId`, which is not a secret.
    sprayWallUuid: UUIDSchema.optional(),
    privacy: DeprecatedClimbPrivacySchema,
  })
  .superRefine(addQuantumFrameIssues)
  .refine((input) => isBoardAngleSupported(input.boardType, input.angle), {
    message: BOARD_ANGLE_VALIDATION_MESSAGE,
    path: ['angle'],
  })
  // On an edit, "stay a draft": a draft is not published with a restricted
  // audience. A climb that is already published stays published (updateClimb
  // never turns one back into a draft); its audience was already gone.
  .transform(({ privacy, ...climb }) => (asksForRestrictedAudience(privacy) ? { ...climb, isDraft: true } : climb));

export const MoonBoardHoldsInputSchema = z.object({
  start: z.array(z.string()).default([]),
  hand: z.array(z.string()).default([]),
  finish: z.array(z.string()).default([]),
});

export const SaveMoonBoardClimbInputSchema = z
  .object({
    boardType: z.literal('moonboard'),
    layoutId: z.number().int().positive('Layout ID must be positive'),
    name: z.string().min(1).max(200),
    description: z.string().max(2000).optional().default(''),
    holds: MoonBoardHoldsInputSchema,
    angle: z.number().int().min(0).max(90),
    isDraft: z.boolean().optional(),
    userGrade: z.string().max(20).optional(),
    isBenchmark: z.boolean().optional(),
    // MoonBoard problem "method" as a characteristic token (mutually exclusive).
    // Omitted = the "feet follow hands" default. Source of truth for the token set:
    // CLIMB_CHARACTERISTICS in @boardsesh/shared-schema.
    method: z
      .enum([
        CLIMB_CHARACTERISTICS.METHOD_FOOTLESS,
        CLIMB_CHARACTERISTICS.METHOD_FOOTLESS_KICKBOARD,
        CLIMB_CHARACTERISTICS.METHOD_NO_KICKBOARD,
      ])
      .optional(),
    setter: z.string().max(100).optional(),
    privacy: DeprecatedClimbPrivacySchema,
  })
  .transform(({ privacy, ...climb }) => (asksForRestrictedAudience(privacy) ? { ...climb, isDraft: true } : climb));

export const CheckMoonBoardClimbDuplicatesInputSchema = z.object({
  layoutId: z.number().int().positive('Layout ID must be positive'),
  angle: z.number().int().min(0).max(90),
  climbs: z
    .array(
      z.object({
        clientKey: z.string().min(1).max(200),
        holds: MoonBoardHoldsInputSchema,
      }),
    )
    .min(1)
    .max(100),
});

export const SetterStatsInputSchema = z.object({
  onlyFollowedAuthors: z.boolean().optional(),
  boardName: BoardNameSchema,
  layoutId: z.number().int().positive('Layout ID must be positive'),
  sizeId: z.number().int().positive('Size ID must be positive'),
  setIds: z.string().min(1, 'Set IDs cannot be empty'),
  // Live board angle; Aurora supports negative tilt. Mobile's setter filter
  // sends the live angle here.
  angle: z.number().int().min(-90).max(90),
  search: z.string().max(200).optional(),
  // Only Woods reads it: without it a setter is counted for the browsed angle's
  // climbs alone, the same restriction the list applies (#5642).
  crossAngleStats: z.boolean().optional(),
});

export const SimilarClimbsInputSchema = z
  .object({
    boardType: BoardNameSchema,
    layoutId: z.number().int().positive('Layout ID must be positive'),
    // Size-scopes the candidate set on boards whose sizes reuse hold ids (Woods).
    // Optional everywhere: other boards ignore it, and on Woods the target
    // climb's own compatible sizes fill it in when a climbUuid is supplied.
    sizeId: z.number().int().positive('Size ID must be positive').optional().nullable(),
    threshold: z.number().min(0).max(1).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    // ExternalUUIDSchema keeps these aligned with the rest of the codebase
    // (favorites, playlists, etc.) and length-bounds them so a malformed
    // string can't reach the underlying SQL.
    excludeClimbUuid: ExternalUUIDSchema.optional(),
    // Aurora boards support negative tilt (e.g. -5°); angle is only an optional
    // stats-join key here, so a non-matching value nulls the join rather than erroring.
    angle: z.number().int().min(-90).max(90).optional(),
    climbUuid: ExternalUUIDSchema.optional(),
    frames: z.string().min(1).max(10000).optional(),
  })
  .refine((input) => Boolean(input.climbUuid) !== Boolean(input.frames), {
    message: 'Provide exactly one of climbUuid or frames',
  });
