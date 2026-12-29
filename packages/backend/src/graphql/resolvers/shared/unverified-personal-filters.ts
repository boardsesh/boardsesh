import { GraphQLError } from 'graphql';
import { USER_SPECIFIC_SEARCH_PARAMS, type ConnectionContext } from '@boardsesh/shared-schema';

/**
 * The filters that pick climbs by one climber's own data. Not `useMyGrades`: it
 * hides nothing by itself, and its documented fallback is the crowd's grade.
 */
const PERSONAL_FILTERS = USER_SPECIFIC_SEARCH_PARAMS.filter((param) => param !== 'useMyGrades');

type PersonalFilters = Partial<Record<(typeof USER_SPECIFIC_SEARCH_PARAMS)[number], unknown>>;

/**
 * Refuse personal filters from a caller whose credential did not verify.
 *
 * GraphQL HTTP reads an expired bearer as anonymous, so public operations keep
 * working. With nobody to filter for, a personal filter is then dropped (every
 * climb under "Unsent") or matches nothing (no liked climbs). The 401 makes every shipped app refresh
 * its token and ask again. When the refresh can't get through, the app keeps the
 * session and shows its error state; only a refused refresh signs it out.
 *
 * A caller who sent no credential keeps the anonymous behaviour.
 */
export function refuseUnverifiedPersonalFilters(ctx: ConnectionContext, filters: PersonalFilters): void {
  if (ctx.isAuthenticated || !ctx.authCredentialProvided) {
    return;
  }
  if (PERSONAL_FILTERS.some((param) => !!filters[param])) {
    throw new GraphQLError('Authentication is required', {
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    });
  }
}
