import * as Sentry from '@sentry/nextjs';
import { eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/db';
import * as schema from '@/app/lib/db/schema';

/**
 * The cutoff generation a new login is stamped with: 0 when the climber has no
 * cutoff row. Rotations never call this; they keep the login's stamp. A failed
 * read also stamps 0 and lets the sign-in through: generations only rise, so a
 * low stamp can end the cookie sooner but never let it outlive a reset. For a
 * climber whose generation has moved, the backend refuses that cookie, so the
 * emission check answers 401 before any cookie is sent and the sign-in fails.
 * Each failure is reported to Sentry so a run of them (or a web role that
 * lost SELECT on the table) raises an issue instead of quietly failing sign-ins.
 */
export async function signInGeneration(userId: string): Promise<number> {
  try {
    const [cutoff] = await getDb()
      .select({ generation: schema.authSubjectCutoffs.generation })
      .from(schema.authSubjectCutoffs)
      .where(eq(schema.authSubjectCutoffs.userId, userId))
      .limit(1);
    return cutoff?.generation ?? 0;
  } catch {
    console.warn(JSON.stringify({ event: 'auth_generation_read_unavailable', phase: 'jwt' }));
    Sentry.captureMessage('auth_generation_read_unavailable', {
      level: 'warning',
      tags: { area: 'auth', phase: 'jwt' },
      fingerprint: ['auth_generation_read_unavailable'],
    });
    return 0;
  }
}
