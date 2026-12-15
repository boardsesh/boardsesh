/**
 * The year recap push's dry run (docs/product/year-recap-push.md): how many
 * climbers the sweep would reach for a recap year and a sends bar, counted
 * the way the sweep counts them (a live push token, no claim for the year yet,
 * enough sends), and how many at each UTC hour, for sizing the per-run cap.
 * Prints counts, never an id. Reads in one REPEATABLE READ READ ONLY
 * transaction, on a standby unless --allow-primary says otherwise.
 *
 *   DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
 *     vp exec tsx packages/backend/src/scripts/year-recap-push-audience.ts --year 2026 --min-sends 50
 *
 * Both options are optional: the year defaults to the one a push today would
 * name (or last year outside December and January), the bar to the sweep's own
 * (YEAR_RECAP_PUSH_MIN_SENDS, else 50).
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { closePool } from '@boardsesh/db/client';
import { db } from '../db/client';
import { yearRecapPushMinSends, yearRecapPushYear } from '../services/year-recap-push/schedule';
import { countYearRecapPushAudience, type YearRecapAudience } from '../services/year-recap-push/standing';

const LOG_PREFIX = '[year-recap-push-audience]';

export type AudienceOptions = { year: number; minSends: number; allowPrimary: boolean };

export function parseAudienceArgs(argv: readonly string[], now: Date = new Date()): AudienceOptions {
  const values = new Map<string, string>();
  let allowPrimary = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--allow-primary') {
      allowPrimary = true;
    } else if ((flag === '--year' || flag === '--min-sends') && !values.has(flag)) {
      const value = argv[index + 1];
      if (!value || !/^\d+$/.test(value)) {
        throw new Error(`${flag} needs a whole number`);
      }
      values.set(flag, value);
      index += 1;
    } else {
      throw new Error(`Unknown or repeated option: ${flag}`);
    }
  }
  const year = Number(values.get('--year') ?? yearRecapPushYear(now) ?? now.getUTCFullYear() - 1);
  // The sweep's own floor applies: a bar under the recap line reads as that line.
  const minSends = yearRecapPushMinSends({
    YEAR_RECAP_PUSH_MIN_SENDS: values.get('--min-sends') ?? process.env.YEAR_RECAP_PUSH_MIN_SENDS,
  });
  return { year, minSends, allowPrimary };
}

/** One line per bucket: the total, the fallback window, then each UTC hour that has anyone. */
export function formatAudience(options: AudienceOptions, audience: YearRecapAudience): string {
  const hours = audience.byHourUtc
    .map((count, hour) => (count > 0 ? ` ${String(hour).padStart(2, '0')}:00=${count}` : ''))
    .join('');
  return `${LOG_PREFIX} year=${options.year} minSends=${options.minSends} eligible=${audience.eligible} fallback19-22=${audience.fallback} byHourUtc:${hours || ' none'}\n`;
}

async function main(argv: readonly string[]): Promise<void> {
  const options = parseAudienceArgs(argv);
  const now = new Date();
  const audience = await db.transaction(
    async (transaction) => {
      const [session] = await transaction.execute<{ readOnly: string; standby: boolean }>(
        sql`SELECT current_setting('transaction_read_only') AS "readOnly", pg_is_in_recovery() AS standby`,
      );
      if (session?.readOnly !== 'on') {
        throw new Error('The transaction is not read only; nothing was counted.');
      }
      if (!session.standby && !options.allowPrimary) {
        throw new Error('That database is a primary. Use the read-only standby, or pass --allow-primary.');
      }
      return countYearRecapPushAudience(options.year, options.minSends, now, transaction);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  process.stdout.write(formatAudience(options, audience));
}

// Only when executed directly; the tests import parseAudienceArgs.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2))
    .catch((error: unknown) => {
      process.stderr.write(`${LOG_PREFIX} ${error instanceof Error ? error.message : 'failed'}\n`);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
