import { GraphQLError } from 'graphql';
import { USER_SPECIFIC_SEARCH_PARAMS, type ConnectionContext } from '@boardsesh/shared-schema';

/**
 * The filters that pick climbs by one climber's own data. Not `useMyGrades`: it
 * hides nothing by itself, and its documented fallback is the crowd's grade.
 */
const PERSONAL_FILTERS = USER_SPECIFIC_SEARCH_PARAMS.filter((param) => param !== 'useMyGrades');

type PersonalFilters = Partial<Record<(typeof USER_SPECIFIC_SEARCH_PARAMS)[number], unknown>>;

/**
 * Refuse a caller who sent a credential that did not verify, for an answer that
 * is only true of a caller who is somebody else, or nobody.
 *
 * GraphQL HTTP reads an expired bearer as anonymous, so public operations keep
 * working, but the climber behind it is still signed in on the phone. The 401
 * makes every shipped app refresh its token and ask again. When the refresh
 * can't get through, the app keeps the session and shows its error state; only a
 * refused refresh signs it out.
 *
 * A caller who sent no credential keeps the anonymous behaviour.
 */
export function refuseUnverifiedCredential(ctx: ConnectionContext): void {
  if (!ctx.isAuthenticated && ctx.authCredentialProvided) {
    throw new GraphQLError('Authentication is required', {
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    });
  }
}

/**
 * `refuseUnverifiedCredential` for a request with a personal filter. With nobody
 * to filter for, the filter is dropped (every climb under "Unsent") or matches
 * nothing (no liked climbs).
 */
export function refuseUnverifiedPersonalFilters(ctx: ConnectionContext, filters: PersonalFilters): void {
  if (PERSONAL_FILTERS.some((param) => !!filters[param])) {
    refuseUnverifiedCredential(ctx);
  }
}
