import { z } from 'zod';
import type { AuroraExportData } from '@boardsesh/aurora-sync/json-import';
import { normalizeTimestamp } from '@boardsesh/aurora-sync/normalize-timestamp';
import type { StrippedMoonBoardExportData } from '@boardsesh/shared-schema';
import { getPostgresConstraintName, getPostgresErrorCode } from '../utils/postgres-errors';
import { describeLogbookFileProblem, quoteName } from './logbook-import-file-problem';

/**
 * Finds the value in a climber's file that made an import fail.
 *
 * These checks run after a failure and are not part of the request schemas. An
 * import only trips over a bad value in a row it saves. It leaves out a row whose
 * climb we don't know, or that is in the logbook already, and saves the rest. Checked
 * up front, that row would refuse the whole file.
 */

const LARGEST_SAVED_NUMBER = 2_147_483_647;

/** The index on climb names. Postgres limits what fits in it, not how long the text is. */
const CLIMB_NAME_INDEX = 'board_climbs_name_idx';

function isSavableDate(date: string): boolean {
  try {
    // Postgres has no year 0, and JavaScript writes years past 9999 in a form it can't read.
    return /^(?!0000)\d{4}-/.test(normalizeTimestamp(date));
  } catch {
    return false;
  }
}

const dateProblem = { message: 'should be a date like 2026-01-31 18:30:00' };
const savableDate = z.string().refine(isSavableDate, dateProblem);
const savableDateOrNothing = z.string().refine((date) => date === '' || isSavableDate(date), dateProblem);
const savableText = z.string().refine((text) => !text.includes('\0'), {
  message: "has a character in it that we can't save",
});

const savableAuroraTick = z.object({
  climb: savableText,
  angle: z.int32(),
  count: z.int32(),
  tries: z.int32().optional(),
  climbed_at: savableDate,
  created_at: savableDateOrNothing,
});

const savableAuroraExport = z.object({
  user: z.object({ username: savableText }),
  climbs: z.array(
    z.object({
      name: savableText,
      description: savableText.optional(),
      created_at: savableText,
      holds: z.array(z.object({ x: z.int32(), y: z.int32() })),
    }),
  ),
  ascents: z.array(savableAuroraTick),
  attempts: z.array(savableAuroraTick),
  circuits: z.array(z.object({ climbs: z.array(savableText) })),
});

const savableMoonBoardExport = z.object({
  logs: z.array(
    z.object({
      name: savableText.optional(),
      comment: savableText.optional(),
      attempts: z.int32(),
      // "12th try" is saved as the number 12.
      tries: z.string().refine((tries) => Number(tries.match(/\d+/)?.[0] ?? 0) <= LARGEST_SAVED_NUMBER, {
        message: 'is more tries than we can save',
      }),
    }),
  ),
});

/** Whether the import broke on a value: a date that isn't one, or a value Postgres refused (class 22, data exception). */
function isRefusedValue(error: unknown): boolean {
  return error instanceof RangeError || getPostgresErrorCode(error)?.startsWith('22') === true;
}

function describeFirstProblem(savableExport: z.ZodType, data: unknown): string | null {
  const body = { data };
  const checked = z.object({ data: savableExport }).safeParse(body);
  return checked.success ? null : describeLogbookFileProblem(body, checked.error.issues[0]);
}

/** One sentence about the value we could not save, or null when the failure is not about this file. */
export function describeRefusedAuroraValue(error: unknown, data: AuroraExportData): string | null {
  if (getPostgresConstraintName(error) === CLIMB_NAME_INDEX) {
    const [longestName] = data.climbs
      .map((climb) => climb.name)
      .sort((first, second) => Buffer.byteLength(second) - Buffer.byteLength(first));
    return `A climb name in this file is too long for us to save, and the longest one is ${quoteName(longestName)}.`;
  }
  return isRefusedValue(error) ? describeFirstProblem(savableAuroraExport, data) : null;
}

/** As above, for a MoonBoard CSV. */
export function describeRefusedMoonBoardValue(error: unknown, data: StrippedMoonBoardExportData): string | null {
  return isRefusedValue(error) ? describeFirstProblem(savableMoonBoardExport, data) : null;
}
