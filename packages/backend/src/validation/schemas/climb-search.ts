import { z } from 'zod';
import { MAX_OCCUPIED_PLACEMENTS } from '@boardsesh/board-layers';
import { isBoardConfigReleased } from '@boardsesh/board-config/visibility';
import { MAX_SEARCH_PAGE } from '@boardsesh/db/queries/constants';
import { BETA_VIDEO_FILTER_VALUES } from '@boardsesh/shared-schema';
import { BoardNameSchema, UUIDSchema } from './primitives';

// Cap holdsFilter entries: each ANY entry becomes a LIKE scan over board_climbs.frames
// (no trigram index there), so an unbounded record is a cheap amplification vector on
// an anonymous endpoint. 300 is far above the number of holds anyone taps by hand —
// though no longer above every board's hold count, since a Woods 12x12 has 894.
const MAX_HOLD_FILTER_ENTRIES = 300;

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
    betaVideoFilter: z.enum(BETA_VIDEO_FILTER_VALUES).optional(),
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
