import { z } from 'zod';
import { AURORA_BOARDS, SUPPORTED_BOARDS, SESSION_NOTES_MAX_LENGTH } from '@boardsesh/shared-schema';
import { clipForMessage } from '../../utils/clip-for-message';

// PostgreSQL rejects NUL and unpaired surrogates in jsonb strings. Unicode
// mode treats valid surrogate pairs as one code point, preserving emoji.
export const PostgresTextSchema = z.string().refine((text) => !text.includes('\0') && !/\p{Cs}/u.test(text));

/**
 * UUID validation schema
 */
export const UUIDSchema = z.string().uuid('Invalid UUID format');

/**
 * External UUID schema for Aurora API climb UUIDs (non-standard format without dashes)
 */
export const ExternalUUIDSchema = z.string().min(1, 'UUID cannot be empty').max(50, 'UUID too long');

/**
 * Session ID validation schema
 * Allows UUIDs and alphanumeric strings with hyphens (for testing and backwards compatibility)
 */
export const SessionIdSchema = z
  .string()
  .min(1, 'Session ID cannot be empty')
  .max(100, 'Session ID too long')
  .regex(/^[a-zA-Z0-9-]+$/, 'Session ID must be alphanumeric with hyphens only');

export const ParticipantIdSchema = z
  .string()
  .min(1, 'Participant ID cannot be empty')
  .max(128, 'Participant ID too long')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Participant ID must be alphanumeric with hyphens or underscores only');

/**
 * GPS coordinate validation schemas
 */
export const LatitudeSchema = z.number().min(-90, 'Latitude must be >= -90').max(90, 'Latitude must be <= 90');
export const LongitudeSchema = z.number().min(-180, 'Longitude must be >= -180').max(180, 'Longitude must be <= 180');

export const GPSCoordinatesSchema = z.object({
  latitude: LatitudeSchema,
  longitude: LongitudeSchema,
});

/**
 * Username validation schema
 */
export const UsernameSchema = z.string().min(1, 'Username cannot be empty').max(50, 'Username too long');

/**
 * Board path validation schema
 */
export const BoardPathSchema = z.string().min(1, 'Board path cannot be empty').max(1000, 'Board path too long');

/**
 * Session name validation schema
 */
export const SessionNameSchema = z.string().max(100, 'Session name too long').optional();

/**
 * Session notes (end-of-session recap) validation schema. Max length mirrors
 * the shared SESSION_NOTES_MAX_LENGTH constant.
 */
export const SessionNotesSchema = z.string().max(SESSION_NOTES_MAX_LENGTH, 'Session notes too long');

/** The longest picture address we take, and the longest a profile saves: joining a crew sends the saved one back. */
export const MAX_AVATAR_URL_LENGTH = 500;

/**
 * Avatar URL validation schema
 */
export const AvatarUrlSchema = z
  .string()
  .max(MAX_AVATAR_URL_LENGTH, 'Avatar URL too long')
  .refine(
    (url) => url.startsWith('http://') || url.startsWith('https://') || url.startsWith('/'),
    'Avatar URL must use http(s) or be a relative path',
  )
  .optional();

/**
 * Board name validation schema
 */
export const BoardNameSchema = z.enum(SUPPORTED_BOARDS, {
  error: `Board name must be ${SUPPORTED_BOARDS.join(', ')}`,
});

/**
 * A board with an Aurora account behind it — the six in `AURORA_BOARDS`.
 *
 * Deliberately NOT `BoardNameSchema`. Anything that reaches an Aurora-only map
 * (`HOST_BASES`, `API_HOSTS`, `WEB_HOSTS`) must be narrowed here first: those
 * maps are `Record<AuroraBoardName, string>`, so a code-driven board type indexes
 * them to `undefined` and the client builds `https://undefined.com` — a real,
 * registered host — and posts the user's username and password to it.
 *
 * `BoardNameSchema` cannot be tightened instead: every other board-typed input
 * in the app legitimately accepts the code-driven boards.
 */
export const AuroraBoardNameSchema = z.enum(AURORA_BOARDS, {
  error: `Board name must be an Aurora board: ${AURORA_BOARDS.join(', ')}`,
});

/**
 * A non-empty comma-separated list of decimal integer IDs. This deliberately
 * validates without normalising so callers that persist the submitted config
 * retain the exact representation they received.
 */
export const NumericCsvSchema = z
  .string()
  .min(1, 'Set IDs cannot be empty')
  .max(256, 'Set IDs too long')
  .regex(/^\d+(,\d+)*$/, 'Set IDs must be a comma-separated list of integers');

/**
 * Slug validation schema
 */
export const SlugSchema = z
  .string()
  .min(1, 'Slug cannot be empty')
  .max(200, 'Slug too long')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens');

/**
 * Radius validation schema (for nearby sessions)
 */
export const RadiusMetersSchema = z.number().min(100, 'Radius too small').max(50000, 'Radius too large').optional();

/**
 * Queue index validation schema (for reorder operations)
 */
export const QueueIndexSchema = z.number().int('Index must be an integer').min(0, 'Index cannot be negative');

/**
 * Queue item identifier schema (for remove/reorder operations)
 */
export const QueueItemIdSchema = z.string().min(1, 'Queue item ID cannot be empty').max(100, 'Queue item ID too long');

/**
 * Climb UUID schema for resolver inputs. Matches the lenient `ExternalUUIDSchema`
 * shape rather than `UUIDSchema` — Aurora climb UUIDs are not always
 * dash-formatted standard UUIDs (Kilter/Tension store them as compact strings)
 * and the wall-confirm path has to accept whatever the queue item already
 * stores client-side.
 */
export const ClimbUuidSchema = z.string().min(1, 'Climb UUID cannot be empty').max(64, 'Climb UUID too long');

/**
 * BLE board serial schema. The Aurora boards' BLE peripherals advertise a
 * short alphanumeric serial inside the `#…@` segment of the device name
 * (e.g. "Kilter Board#751737@3", "Tension Board#KB-AB12-CD34@3").
 *
 * Tightened from the original `[A-Za-z0-9_:-]{1,64}` regex:
 *  - Minimum length 4. Real Aurora serials are at least four characters; a
 *    one-character serial would never come out of the BLE parser and only
 *    weakens grief-vector defence.
 *  - 32-character cap. Aurora serials are short; the 64-cap was defence
 *    against accidental long strings but went well past anything the
 *    manufacturer would ever ship.
 *  - Underscores removed from the allowed set. The BLE parser at
 *    `bluetooth-aurora.ts:70` extracts whatever sits between `#` and `@` —
 *    Aurora's published serials are alphanumeric with optional dashes (and
 *    occasional colons in multi-segment cases). Underscores never come back
 *    from the parser, so allowing them only widened the surface for malformed
 *    inputs ending up in Redis values.
 */
/**
 * Canonical serial: trimmed + upper-cased. Aurora controller serials are
 * effectively case-insensitive hardware ids, so two phones whose BLE device
 * names differ only in case/whitespace must resolve to the SAME board instead
 * of minting duplicates. Apply everywhere a serial is stored or compared so the
 * resolve path, the lookup path, and the DB rows all agree.
 */
export function normalizeSerial(serial: string): string {
  return serial.trim().toUpperCase();
}

export const BoardSerialSchema = z
  .string()
  .trim()
  .min(4, 'Board serial too short')
  .max(32, 'Board serial too long')
  .regex(/^[A-Za-z0-9:-]+$/, 'Board serial must be alphanumeric (colon and hyphen allowed)')
  .transform(normalizeSerial);

/**
 * Input that failed schema validation. Still an `Error` with the same message, so
 * clients see no change; the type lets a caller tell "bad input" from a real
 * failure without matching on message text.
 */
export class InputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputValidationError';
  }
}

const MAX_ISSUES_IN_MESSAGE = 10;
/** Room for ten of our own messages, some of which list every board. */
const MAX_ISSUES_TEXT_LENGTH = 1000;

/** What is wrong with an input, kept short: the first issues, on one line. */
function describeIssues(error: z.ZodError): string {
  const messages = error.issues.slice(0, MAX_ISSUES_IN_MESSAGE).map((issue) => issue.message);
  return clipForMessage(messages.join(', '), MAX_ISSUES_TEXT_LENGTH);
}

/**
 * Validate input and throw a user-friendly error if invalid.
 */
export function validateInput<T>(schema: z.ZodSchema<T>, data: unknown, fieldName?: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new InputValidationError(`Invalid ${fieldName || 'input'}: ${describeIssues(result.error)}`);
  }
  return result.data;
}

/**
 * Parse an array input leniently: enforce the length cap on the raw payload
 * (memory-exhaustion guard), then validate each element independently and
 * DROP any element that fails `itemSchema` instead of rejecting the whole
 * array. `z.array(itemSchema).safeParse` fails the ENTIRE array on one bad
 * element, which is the wrong failure mode for a client-authoritative batch
 * sync — one legacy/malformed queue item used to wedge `setQueue` for a
 * user's whole queue indefinitely (issue #3857). Use this wherever losing the
 * whole batch is worse than silently dropping one bad element (the drop is
 * observable via the returned count) — e.g. `setQueue`'s `queue` and
 * `joinSession`'s `initialQueue`. Single-item mutations should keep using
 * `validateInput` and hard-reject; that's a normal, expected failure there.
 */
export function parseArrayTolerant<T>(
  itemSchema: z.ZodSchema<T>,
  data: unknown,
  fieldName: string,
  maxLength: number,
): { items: T[]; droppedCount: number } {
  // Don't repeat fieldName in the inner message — the outer `throw` below
  // already prefixes it (`Invalid ${fieldName}: ...`), so a per-issue
  // "${fieldName} too large" would read as "Invalid queue: queue too large".
  const arrayResult = z.array(z.unknown()).max(maxLength, 'too large').safeParse(data);
  if (!arrayResult.success) {
    throw new Error(`Invalid ${fieldName}: ${describeIssues(arrayResult.error)}`);
  }
  const items: T[] = [];
  let droppedCount = 0;
  for (const rawItem of arrayResult.data) {
    const itemResult = itemSchema.safeParse(rawItem);
    if (itemResult.success) {
      items.push(itemResult.data);
    } else {
      droppedCount++;
    }
  }
  return { items, droppedCount };
}
