import { z } from 'zod';
import { GYM_CLAIM_MESSAGE_MAX_LENGTH } from '@boardsesh/gym-claim';
import { GYM_HOURS_MAX_LENGTH } from '@boardsesh/shared-schema';
import { UUIDSchema, LatitudeSchema, LongitudeSchema, SlugSchema, BoardNameSchema } from './primitives';

/**
 * Gym member role validation schema (all roles). Used for reads/display.
 */
export const GymMemberRoleSchema = z.enum(['admin', 'editor', 'member']);

/**
 * Roles assignable via addGymMember. `editor` is intentionally excluded: write
 * access is granted only through grantGymWriteAccess (owner/admin/community-leader
 * gate), so it can't be planted through the looser member-management path.
 */
export const AddGymMemberRoleSchema = z.enum(['admin', 'member']);

/**
 * Website URL: a valid http(s) URL. Rejecting other schemes (javascript:, data:)
 * matters because the website is rendered as an href on web and is the basis for
 * domain-verified ownership claims.
 */
export const GymWebsiteSchema = z
  .string()
  .url('Invalid website URL')
  .max(500)
  .refine((value) => /^https?:\/\//i.test(value), 'Website must start with http:// or https://');

/**
 * Brand colour: exactly #RRGGBB (six hex digits). The kiosk and embed surfaces
 * read these straight into CSS custom properties, so anything looser is rejected.
 */
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be #RRGGBB');

/**
 * Gym logo URL: either a backend-relative static path we serve ourselves
 * (exactly `/static/gym-logos/<uuid>.<ext>[?v=...]`, as written by
 * POST /api/gym-logos — full-pattern matched so no traversal or other-path
 * strings slip through) or a well-formed https URL, capped at 500 chars.
 * Rejecting other schemes (javascript:, data:, http:) matters because the logo
 * renders as an `<img src>` on the kiosk/embed surfaces.
 */
const STATIC_GYM_LOGO_PATH_REGEX =
  /^\/static\/gym-logos\/[0-9a-f-]{36}(?:\.[0-9a-f-]{36})?\.(jpg|jpeg|png|gif|webp)(\?v=[\w-]+)?$/i;

function isValidHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export const GymLogoUrlSchema = z
  .string()
  .max(500)
  .refine(
    (value) => STATIC_GYM_LOGO_PATH_REGEX.test(value) || isValidHttpsUrl(value),
    'Logo URL must be an https URL or a Boardsesh static gym-logo path',
  );

/**
 * Gym photo URL (`gyms.image_url`): exactly `/static/gym-photos/<uuid>.<ext>
 * [?v=...]`, as written by POST /api/gym-photos. Nothing else — deliberately
 * stricter than GymLogoUrlSchema, which also accepts an https URL.
 *
 * No off-site branch, because the photo renders as an `<img src>`, as
 * `openGraph.images` and as the JSON-LD `image` on a PUBLIC page. An arbitrary
 * https URL there makes every visitor's browser — plus the Slack, X and Facebook
 * scrapers following a boardsesh.com link — fetch a third party's server and
 * hand it their IP, and image moderation is explicitly out of scope for this
 * feature. The column is NULL on all 4,740 live rows, so unlike the logo there
 * is no legacy off-site data to preserve: an https branch would protect nothing
 * and only widen what the column can hold.
 *
 * This replaced a plain `z.string().url()`, which was wrong in both directions:
 * it ACCEPTED `javascript:` and `data:` URLs — which reach that same `<img src>`
 * and JSON-LD — while REJECTING our own relative upload path, so every console
 * upload would have 400'd on the follow-up updateGym and orphaned the object it
 * had just stored.
 */
const STATIC_GYM_PHOTO_PATH_REGEX =
  /^\/static\/gym-photos\/[0-9a-f-]{36}(?:\.[0-9a-f-]{36})?\.(jpg|jpeg|png|gif|webp)(\?v=[\w-]+)?$/i;

export const GymPhotoUrlSchema = z
  .string()
  .max(500)
  .refine((value) => STATIC_GYM_PHOTO_PATH_REGEX.test(value), 'Photo URL must be a Boardsesh static gym-photo path');

/**
 * Opening hours are one free-text line the gym writes itself, so the only server
 * rule is a length cap — enough room for a week of hours plus a holiday note,
 * short enough that the public gym page can't be used as a text dump. The cap
 * lives in @boardsesh/shared-schema so the form's maxLength and this validator
 * can't drift apart.
 *
 * Blank-vs-null is NOT decided here: updateGym normalises a whitespace-only
 * value to null so it clears the hours and their confirmation stamp together.
 */
export const GymHoursSchema = z.string().max(GYM_HOURS_MAX_LENGTH, 'Opening hours too long');

/**
 * Cap on `CreateGymInput.duplicateCheck.acknowledgedGymUuids`. createGym's
 * duplicate check reads this many similar gyms, so a climber who acknowledges
 * them round by round (five a refusal) can always name every one. The web
 * client keeps the most recent this-many it was shown.
 */
export const MAX_ACKNOWLEDGED_GYM_UUIDS = 50;

/**
 * createGym's duplicate check. Absent (or null) means REJECT_IF_FOUND: unlike
 * createBoard's opt-in wall check, every gym create is checked, because a
 * second listing of a real gym splits its boards, followers and claim.
 */
export const GymDuplicateCheckSchema = z.object({
  mode: z.enum(['REJECT_IF_FOUND', 'CONFIRMED_SEPARATE']),
  acknowledgedGymUuids: z
    .array(UUIDSchema)
    .max(MAX_ACKNOWLEDGED_GYM_UUIDS, `At most ${MAX_ACKNOWLEDGED_GYM_UUIDS} acknowledged gyms`)
    .nullish(),
});

/**
 * Create gym input validation schema
 */
export const CreateGymInputSchema = z
  .object({
    clientMutationId: UUIDSchema.nullish(),
    // Trimmed before the length checks, so "  " is empty and the stored name,
    // the slug and the duplicate check all see the same text.
    name: z.string().trim().min(1, 'Gym name cannot be empty').max(100, 'Gym name too long'),
    description: z.string().max(500, 'Description too long').optional(),
    hours: GymHoursSchema.optional(),
    address: z.string().max(300, 'Address too long').optional(),
    website: GymWebsiteSchema.optional(),
    contactEmail: z.string().email('Invalid email').max(200).optional(),
    contactPhone: z.string().max(30, 'Phone number too long').optional(),
    latitude: LatitudeSchema.optional(),
    longitude: LongitudeSchema.optional(),
    isPublic: z.boolean().optional(),
    isListed: z.boolean().optional(),
    imageUrl: GymPhotoUrlSchema.optional(),
    boardUuid: UUIDSchema.optional(),
    duplicateCheck: GymDuplicateCheckSchema.nullish(),
  })
  .refine((input) => !input.clientMutationId || !input.boardUuid, {
    message: 'A gym save with clientMutationId cannot include boardUuid',
  });

/**
 * Update gym input validation schema
 */
export const UpdateGymInputSchema = z.object({
  gymUuid: UUIDSchema,
  name: z.string().min(1).max(100).optional(),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional().nullable(),
  hours: GymHoursSchema.optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  website: GymWebsiteSchema.optional().nullable(),
  contactEmail: z.string().email().max(200).optional().nullable(),
  contactPhone: z.string().max(30).optional().nullable(),
  latitude: LatitudeSchema.optional().nullable(),
  longitude: LongitudeSchema.optional().nullable(),
  isPublic: z.boolean().optional(),
  isListed: z.boolean().optional(),
  imageUrl: GymPhotoUrlSchema.optional().nullable(),
  logoUrl: GymLogoUrlSchema.optional().nullable(),
  brandPrimaryColor: HexColorSchema.optional().nullable(),
  brandAccentColor: HexColorSchema.optional().nullable(),
  brandBackgroundColor: HexColorSchema.optional().nullable(),
});

/**
 * Grant gym write (editor) access input validation schema
 */
export const GrantGymWriteAccessInputSchema = z.object({
  gymUuid: UUIDSchema,
  userId: z.string().min(1, 'User ID cannot be empty'),
});

/**
 * Revoke gym write (editor) access input validation schema
 */
export const RevokeGymWriteAccessInputSchema = z.object({
  gymUuid: UUIDSchema,
  userId: z.string().min(1, 'User ID cannot be empty'),
});

/**
 * Request gym claim input validation schema
 */
export const RequestGymClaimInputSchema = z.object({
  gymUuid: UUIDSchema,
  claimEmail: z.string().email('Invalid email').max(200).optional(),
  message: z.string().max(GYM_CLAIM_MESSAGE_MAX_LENGTH, 'Message too long').optional(),
});

/**
 * Report-a-duplicate input validation schema. An owner (or any signed-in climber)
 * who sees a second listing of a gym flags the pair for the admin merge queue.
 * The resolver additionally checks the two uuids are distinct and both live.
 */
export const ReportGymDuplicateInputSchema = z.object({
  gymUuid: UUIDSchema,
  duplicateGymUuid: UUIDSchema,
  note: z.string().max(GYM_CLAIM_MESSAGE_MAX_LENGTH, 'Note too long').optional(),
});

/**
 * Review gym claim input validation schema (admin)
 */
export const ReviewGymClaimInputSchema = z.object({
  claimId: z.coerce.number().int().positive(),
  decision: z.enum(['approve', 'deny']),
});

/**
 * Take back an approved gym claim (global admin). A blank reason is no reason.
 */
export const RevertGymClaimInputSchema = z.object({
  claimId: z.coerce.number().int().positive(),
  reason: z
    .string()
    .trim()
    .max(GYM_CLAIM_MESSAGE_MAX_LENGTH, 'Reason too long')
    .nullish()
    .transform((reason) => reason || null),
});

/**
 * Pending gym claims list input validation schema (admin)
 */
export const PendingGymClaimsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Claims that approved themselves (admin). `claimId` narrows it to the one the
 * daily digest's revert link names.
 */
export const AutoApprovedGymClaimsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
  claimId: z.coerce.number().int().positive().nullish(),
});

/**
 * Add gym member input validation schema
 */
export const AddGymMemberInputSchema = z.object({
  gymUuid: UUIDSchema,
  userId: z.string().min(1, 'User ID cannot be empty'),
  role: AddGymMemberRoleSchema,
});

/**
 * Remove gym member input validation schema
 */
export const RemoveGymMemberInputSchema = z.object({
  gymUuid: UUIDSchema,
  userId: z.string().min(1, 'User ID cannot be empty'),
});

/**
 * Follow gym input validation schema
 */
export const FollowGymInputSchema = z.object({
  gymUuid: UUIDSchema,
});

/**
 * My gyms input validation schema
 */
export const MyGymsInputSchema = z.object({
  includeFollowed: z.boolean().optional(),
  includeManaged: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Search gyms input validation schema
 */
export const SearchGymsInputSchema = z.object({
  query: z.string().max(200).optional(),
  boardTypes: z.array(BoardNameSchema).max(10).optional(),
  layoutIds: z.array(z.number().int().nonnegative()).max(50).optional(),
  sizeIds: z.array(z.number().int().nonnegative()).max(50).optional(),
  // `min(-90)` rather than the `.nonnegative()` its siblings use: Grasshopper's
  // angle ladder starts at -5 (`ANGLES.grasshopper`), so a non-negative bound
  // would throw on a legal filter.
  //
  // Deliberately a SANITY range, not a catalogue check. The real legal set is
  // per board and lives in `ANGLES`; asserting it here would duplicate the
  // catalogue in the validation layer and make adding a board a two-file change
  // — and a value no board offers is an empty result set, not an attack. The
  // callers that build these URLs validate against `ANGLES` before sending
  // (`buildAngleOptions` in @boardsesh/gym-filters), which is where the
  // vocabulary belongs.
  //
  // No `.default()`, for the same reason spelled out on `requireSlug` below — an
  // omitted field must leave the emitted SQL byte-identical for every existing
  // caller.
  angles: z.array(z.number().int().min(-90).max(90)).max(50).optional(),
  multiBoardTypeOnly: z.boolean().optional(),
  // Deliberately no `.default(false)`: a default would make the resolver emit the
  // slug predicate decision for every existing caller (mobile's useNearbyGyms,
  // the gym picker) instead of leaving their rendered SQL byte-identical.
  requireSlug: z.boolean().optional(),
  requireLocation: z.boolean().optional(),
  prioritizeClaimed: z.boolean().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  radiusKm: z.number().min(0.1).max(500).optional().default(50),
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Find similar gyms input validation schema. Powers the "is this gym already on
 * Boardsesh?" dedup suggestions surfaced during gym creation. Coordinates are
 * optional — with them the resolver adds proximity tiers, without them it falls
 * back to name-only matching.
 */
export const FindSimilarGymsInputSchema = z.object({
  name: z.string().min(1, 'Gym name cannot be empty').max(100, 'Gym name too long'),
  latitude: LatitudeSchema.optional(),
  longitude: LongitudeSchema.optional(),
});

/**
 * Gym members input validation schema
 */
export const GymMembersInputSchema = z.object({
  gymUuid: UUIDSchema,
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Link board to gym input validation schema
 */
export const LinkBoardToGymInputSchema = z.object({
  boardUuid: UUIDSchema,
  gymUuid: UUIDSchema.optional().nullable(),
});

/**
 * Attach stray board to gym input validation schema. Both a target gym and the
 * board are required — the resolver additionally checks the board is a genuine
 * stray candidate for the gym before re-pointing gym_id.
 */
export const AttachBoardToGymInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: UUIDSchema,
  allowSourceGymMerge: z.boolean().optional(),
  expectedCurrentGymUuid: UUIDSchema.nullable().optional(),
});

/**
 * Detach board from gym input validation schema. Same shape as attach; the
 * resolver gates on gym edit access and on the board actually being listed there.
 */
export const DetachBoardFromGymInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: UUIDSchema,
});

/**
 * Gym insights (owner activity dashboard) input validation schema. `period`
 * chooses the window length; the resolver derives the day count and the equally
 * long prior comparison window from it.
 */
export const GymStatsInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: UUIDSchema.nullish(),
  period: z
    .enum(['week', 'month', 'quarter'])
    .nullish()
    .transform((period) => period ?? 'week'),
});

export const SetGymReportingTimeZoneInputSchema = z.object({
  gymUuid: UUIDSchema,
  timeZone: z.string().trim().min(1).max(96).nullish(),
});

export const SetGymReportingBoardAliasInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: UUIDSchema,
  rootBoardUuid: UUIDSchema.nullish(),
});

/**
 * Duplicate-gym cluster list input validation schema (admin)
 */
export const DuplicateGymClustersInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Orphan-gym audit list input validation schema (admin)
 */
export const OrphanGymsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Merge gyms input validation schema (admin). Fold 1–50 duplicates into one
 * canonical survivor. The resolver additionally checks every uuid is a live,
 * un-merged gym and that the canonical is not among the duplicates.
 */
export const MergeGymsInputSchema = z.object({
  canonicalGymUuid: UUIDSchema,
  duplicateGymUuids: z.array(UUIDSchema).min(1, 'Pick at least one duplicate').max(50),
  // Internal administrative callers can retain their rationale in the merge audit.
  reason: z.string().trim().min(10).max(1000).optional(),
  // Explicit acknowledgement required to keep a SYSTEM listing as the survivor
  // over a user-owned or claim-approved duplicate (an inverted pre-selection).
  allowSystemCanonicalOverride: z.boolean().optional().default(false),
});

/**
 * Dismiss gym cluster input validation schema (admin). The full member set is
 * needed to compute the stable cluster signature the dismissal is keyed on.
 */
export const DismissGymClusterInputSchema = z.object({
  gymUuids: z.array(UUIDSchema).min(2, 'A cluster has at least two members').max(50),
  canonicalGymUuid: UUIDSchema,
});
