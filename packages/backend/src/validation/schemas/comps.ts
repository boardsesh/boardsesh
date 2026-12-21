import { z } from 'zod';
import {
  DEFAULT_LIVES,
  ENTRANT_REGISTRATION_STATUSES,
  MAX_LIVES,
  MIN_LIVES,
  SCREEN_NAME_MAX_LENGTH,
} from '@boardsesh/comp-scoring';
import { ClimbUuidSchema, UUIDSchema } from './primitives';

/**
 * Input rules for the comp setup API (docs/product/gym-comps.md). The status
 * rules (what may change in which category status) and the board checks need
 * the database and live in the resolvers.
 */

// The contract's numbers come from @boardsesh/comp-scoring, so the API and the
// scoring fold cannot disagree. Screen names show on a gym TV in large type.
export const COMP_SCREEN_NAME_MAX_LENGTH = SCREEN_NAME_MAX_LENGTH;
export const COMP_GRADE_LABEL_MAX_LENGTH = 16;
export const COMP_MIN_LIVES = MIN_LIVES;
export const COMP_MAX_LIVES = MAX_LIVES;
export const COMP_DEFAULT_LIVES = DEFAULT_LIVES;
/** Most lines one pasted roster may carry. */
export const COMP_MAX_ENTRANTS_PER_PASTE = 100;
/** Most uuids a reorder may name; above any cap on what it reorders. */
const COMP_MAX_REORDER_IDS = 500;

// Control characters (C0, DEL, C1) never belong in a name shown on a screen.
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

/** Length in code points, which is what Postgres `char_length` counts. */
function codePointLength(value: string): number {
  // Code points on purpose: they are what the database CHECK counts, so the two agree.
  // oxlint-disable-next-line typescript/no-misused-spread
  return [...value].length;
}

function trimmedText(label: string, maxLength: number) {
  return z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length > 0, `${label} cannot be empty`)
    .refine((value) => codePointLength(value) <= maxLength, `${label} is longer than ${maxLength} characters`)
    .refine((value) => !CONTROL_CHARACTERS.test(value), `${label} contains a control character`);
}

export const CompScreenNameSchema = trimmedText('Screen name', COMP_SCREEN_NAME_MAX_LENGTH);
const CompNameSchema = trimmedText('Comp name', 80);
const CompCategoryNameSchema = trimmedText('Category name', 60);
const CompDivisionNameSchema = trimmedText('Division name', 40);
const CompGradeLabelSchema = trimmedText('Grade label', COMP_GRADE_LABEL_MAX_LENGTH);

/** Blank clears the description; anything else is kept as written, up to 2000 characters. */
const CompDescriptionSchema = z
  .string()
  .max(2000, 'Description is longer than 2000 characters')
  .transform((value) => (value.trim().length === 0 ? null : value.trim()));

/** The gym's own sign-up page: https only, because it is rendered as a link. */
const CompRegistrationUrlSchema = z
  .string()
  .trim()
  .max(500, 'Sign-up link is longer than 500 characters')
  .url('Sign-up link must be a web address')
  .refine((value) => /^https:\/\//i.test(value), 'Sign-up link must start with https://');

const IsoTimestampSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const CompAngleSchema = z.number().int().min(-5).max(90);
const CompLivesSchema = z
  .number()
  .int()
  .min(COMP_MIN_LIVES, `At least ${COMP_MIN_LIVES} life`)
  .max(COMP_MAX_LIVES, `At most ${COMP_MAX_LIVES} lives`);
const RungPositionSchema = z.number().int().min(1, 'Rung positions start at 1').max(1000);

function uuidList(label: string) {
  return z
    .array(UUIDSchema)
    .min(1, `${label} cannot be empty`)
    .max(COMP_MAX_REORDER_IDS)
    .refine((ids) => new Set(ids).size === ids.length, `${label} names the same item twice`);
}

export const CreateCompInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: UUIDSchema,
  name: CompNameSchema,
  description: CompDescriptionSchema.nullish(),
  registrationUrl: CompRegistrationUrlSchema.nullish(),
  startsAt: IsoTimestampSchema.nullish(),
});

export const UpdateCompInputSchema = z.object({
  compUuid: UUIDSchema,
  name: CompNameSchema.optional(),
  description: CompDescriptionSchema.nullish(),
  registrationUrl: CompRegistrationUrlSchema.nullish(),
  startsAt: IsoTimestampSchema.nullish(),
});

export const CompJudgeArgsSchema = z.object({
  compUuid: UUIDSchema,
  userId: z.string().min(1).max(255),
});

export const AddCompCategoryInputSchema = z.object({
  compUuid: UUIDSchema,
  name: CompCategoryNameSchema,
  angle: CompAngleSchema,
  lives: CompLivesSchema.nullish(),
  plannedStartAt: IsoTimestampSchema.nullish(),
});

export const UpdateCompCategoryInputSchema = z.object({
  categoryUuid: UUIDSchema,
  name: CompCategoryNameSchema.optional(),
  angle: CompAngleSchema.optional(),
  lives: CompLivesSchema.optional(),
  plannedStartAt: IsoTimestampSchema.nullish(),
});

export const ReorderCompCategoriesArgsSchema = z.object({
  compUuid: UUIDSchema,
  categoryUuids: uuidList('Category list'),
});

export const AddCompDivisionInputSchema = z.object({
  categoryUuid: UUIDSchema,
  name: CompDivisionNameSchema,
  startRungPosition: RungPositionSchema.nullish(),
});

export const UpdateCompDivisionInputSchema = z.object({
  divisionUuid: UUIDSchema,
  name: CompDivisionNameSchema.optional(),
  startRungPosition: RungPositionSchema.optional(),
});

export const ImportCompLadderInputSchema = z.object({
  categoryUuid: UUIDSchema,
  playlistUuid: UUIDSchema,
  replace: z.boolean().nullish(),
});

export const ReorderCompRungsArgsSchema = z.object({
  categoryUuid: UUIDSchema,
  rungUuids: uuidList('Rung list'),
});

export const AddCompSpareRungInputSchema = z.object({
  rungUuid: UUIDSchema,
  climbUuid: ClimbUuidSchema,
  mirrored: z.boolean().nullish(),
});

export const UpdateCompRungInputSchema = z.object({
  rungUuid: UUIDSchema,
  gradeLabel: CompGradeLabelSchema.nullish(),
  mirrored: z.boolean().optional(),
});

export const AddCompEntrantInputSchema = z.object({
  categoryUuid: UUIDSchema,
  divisionUuid: UUIDSchema,
  screenName: CompScreenNameSchema,
  nameConsent: z.boolean(),
});

export const AddCompEntrantsInputSchema = z.object({
  categoryUuid: UUIDSchema,
  nameConsent: z.boolean(),
  entrants: z
    .array(z.object({ divisionUuid: UUIDSchema, screenName: CompScreenNameSchema }))
    .min(1, 'Paste at least one name')
    .max(COMP_MAX_ENTRANTS_PER_PASTE, `Paste at most ${COMP_MAX_ENTRANTS_PER_PASTE} names at a time`),
});

export const UpdateCompEntrantInputSchema = z.object({
  entrantUuid: UUIDSchema,
  screenName: CompScreenNameSchema.optional(),
  divisionUuid: UUIDSchema.optional(),
  nameConsent: z.boolean().optional(),
});

export const SetCompRunningOrderArgsSchema = z.object({
  categoryUuid: UUIDSchema,
  entrantUuids: uuidList('Running order'),
});

/** `withdrawn` comes from a scoring event, never from setup. */
const SETUP_ENTRANT_STATUSES = ENTRANT_REGISTRATION_STATUSES.filter(
  (status): status is Exclude<typeof status, 'withdrawn'> => status !== 'withdrawn',
);

export const SetCompEntrantStatusArgsSchema = z.object({
  entrantUuid: UUIDSchema,
  status: z.enum(SETUP_ENTRANT_STATUSES, {
    message: `Status must be ${SETUP_ENTRANT_STATUSES.join(', ')}`,
  }),
});
