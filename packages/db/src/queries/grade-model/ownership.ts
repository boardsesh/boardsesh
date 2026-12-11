import { sql, type SQL } from 'drizzle-orm';
import { GRADE_MODEL_VERSION } from './constants';

/** Explicit producer ownership: do not match standalone MoonBoard jobs or future models. */
export const NIGHTLY_GRADE_MODEL_VERSIONS = ['v1.0', 'v1.1', 'v2.0', 'v2.1', GRADE_MODEL_VERSION] as const;

export function nightlyGradeOwnership(column: SQL): SQL {
  return sql`${column} IN (${sql.join(
    NIGHTLY_GRADE_MODEL_VERSIONS.map((version) => sql`${version}`),
    sql`, `,
  )})`;
}
