import { sql } from 'drizzle-orm';
import { boardseshTicks } from '@boardsesh/db/schema/app';

const reportingFields = [
  'reportingBoardId',
  'reportingGymId',
  'reportingAttribution',
  'reportingTimePrecision',
  'reportingClimbedAt',
  'reportingDate',
  'reportingDateTimeZone',
] as const;

export function hasTickReportingEvidence(tick: typeof boardseshTicks.$inferSelect): boolean {
  return reportingFields.some((field) => tick[field] !== null);
}

/** The planning snapshot exposes presence only. It fingerprints the complete row separately. */
export const tickReportingEvidenceSql = sql`pg_catalog.num_nonnulls(${sql.join(
  reportingFields.map((field) => sql`tick.${sql.identifier(boardseshTicks[field].name)}`),
  sql`, `,
)}) > 0`;
