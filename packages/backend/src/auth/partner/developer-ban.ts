import { and, eq, isNull } from 'drizzle-orm';
import { partnerDeveloperBans } from '@boardsesh/db/schema/auth';
import type { PartnerDatabase } from './tables';

/**
 * Whether Boardsesh has banned this account from the developer console: a
 * `partner_developer_bans` row with no `lifted_at`. One lookup on the partial
 * unique index. Pure Drizzle, so the GraphQL entry point can call it before it
 * loads anything partner OAuth needs.
 *
 * The console asks before every operation, and registration asks again inside
 * its transaction, after the developer's advisory lock, which a ban takes too:
 * a registration that waited behind a ban sees it.
 */
export async function isPartnerDeveloperBanned(
  database: Pick<PartnerDatabase, 'select'>,
  userId: string,
): Promise<boolean> {
  const [ban] = await database
    .select({ id: partnerDeveloperBans.id })
    .from(partnerDeveloperBans)
    .where(and(eq(partnerDeveloperBans.userId, userId), isNull(partnerDeveloperBans.liftedAt)))
    .limit(1);
  return ban !== undefined;
}
