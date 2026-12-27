import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GET_RESOURCE_ACCESS_REQUESTS,
  APPROVE_RESOURCE_ACCESS,
  REVOKE_RESOURCE_ACCESS,
  REQUEST_RESOURCE_ACCESS,
  DECLINE_RESOURCE_ACCESS,
  CANCEL_RESOURCE_ACCESS_REQUEST,
  INVITE_RESOURCE_MEMBER,
  GET_RESOURCE_PRIVACY,
  UPDATE_RESOURCE_PRIVACY,
  type PrivacyContentAudience,
  type PrivacyContentType,
  type PrivacySettings,
  type ResourcePrivacySettings,
} from '@boardsesh/graphql/operations/privacy';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { getHttpClient } from '../client';
import { contentAudience } from '../content-audience';
import { FRIENDS_BOARDS_QUERY_KEY } from './use-friends-boards';
import { BOARDS_BY_SERIAL_NUMBERS_QUERY_KEY, useProfile } from './index';
import { usePrivacySettings, usePrivacySettingsNow } from './use-privacy';
import { refreshAfterOwnPrivacyChange } from '../../privacy/privacy-cache';
import { getConnectivitySnapshot } from '../../connectivity/connectivity-store';

const contentAudienceQuery = (
  userId: string | undefined,
  settings: PrivacySettings | undefined,
  entityType: PrivacyContentType,
  entityId?: string,
) => ({
  queryKey: ['contentAudience', userId, settings?.privacyRevision, entityType, entityId],
  queryFn: ({ signal }: { signal: AbortSignal }) => contentAudience(entityType, entityId ?? '', signal),
  enabled: settings?.enabled === true && !!entityId,
});

export function useContentAudience(
  entityType: PrivacyContentType,
  entityId?: string,
  /** How long until it asks again by itself, going by the last answer. */
  askAgain?: (last: PrivacyContentAudience | undefined) => number | false,
) {
  const { data: settings } = usePrivacySettings();
  const { data: profile } = useProfile();
  return useQuery({
    ...contentAudienceQuery(profile?.id, settings, entityType, entityId),
    refetchInterval: ({ state }) => askAgain?.(state.data) ?? false,
  });
}

type LastAnswer = { audience: PrivacyContentAudience['audience'] | undefined; isGone: boolean };
type ContentAudienceResult = { data?: PrivacyContentAudience; error: unknown };

/** Module scope, so the answer keeps its identity while nothing in it changes. */
const combineContentAudiences = (results: ContentAudienceResult[]): LastAnswer[] =>
  results.map(({ data, error }) => ({
    audience: data?.audience,
    isGone: hasGraphqlErrorCode(error, 'NOT_FOUND'),
  }));

/** `useContentAudience` for a list, in the same order. */
export function useContentAudiences(entityType: PrivacyContentType, entityIds: readonly string[]) {
  const { data: settings } = usePrivacySettings();
  const { data: profile } = useProfile();
  return useQueries({
    queries: entityIds.map((entityId) => contentAudienceQuery(profile?.id, settings, entityType, entityId)),
    combine: combineContentAudiences,
  });
}

/**
 * Asks who can see each of these right now, however fresh the last answer is. In the same order. Where the server
 * can't say, it is what this phone heard last.
 */
export function useAskContentAudiences(entityType: PrivacyContentType) {
  const client = useQueryClient();
  const settingsNow = usePrivacySettingsNow();
  const { data: profile } = useProfile();
  return (entityIds: readonly string[], signal: AbortSignal): Promise<LastAnswer[]> => {
    const settings = settingsNow();
    return Promise.all(
      entityIds.map(async (entityId) => {
        const { queryKey, enabled } = contentAudienceQuery(profile?.id, settings, entityType, entityId);
        const isAsked = enabled && !getConnectivitySnapshot().effectiveOffline;
        try {
          if (isAsked) {
            client.setQueryData(queryKey, await contentAudience(entityType, entityId, signal));
          }
        } catch (error) {
          if (hasGraphqlErrorCode(error, 'NOT_FOUND')) {
            // For whoever shows the last answer.
            void client.invalidateQueries({ queryKey, exact: true });
            return { audience: undefined, isGone: true };
          }
        }
        return { audience: client.getQueryData<PrivacyContentAudience>(queryKey)?.audience, isGone: false };
      }),
    );
  };
}

export function useResourcePrivacy(kind: 'board' | 'session', resourceId?: string) {
  const { data: settings } = usePrivacySettings();
  const { data: profile } = useProfile();
  return useQuery({
    queryKey: ['resourcePrivacy', profile?.id, settings?.privacyRevision, kind, resourceId],
    queryFn: async ({ signal }) =>
      (
        await getHttpClient().request<{ resourcePrivacy: ResourcePrivacySettings | null }>({
          document: GET_RESOURCE_PRIVACY,
          variables: { kind, resourceId },
          signal,
        })
      ).resourcePrivacy,
    enabled: settings?.enabled === true && !!resourceId,
  });
}

export function useUpdateResourcePrivacy() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (
      input: Pick<ResourcePrivacySettings, 'kind' | 'resourceId' | 'audience'> &
        Partial<Pick<ResourcePrivacySettings, 'locationAudience' | 'inheritFollowers' | 'listedToFollowers'>>,
    ) => {
      if (getConnectivitySnapshot().effectiveOffline) {
        throw new Error('Privacy changes require a connection.');
      }
      return (
        await getHttpClient().request<{ updateResourcePrivacy: ResourcePrivacySettings }>(UPDATE_RESOURCE_PRIVACY, {
          input,
        })
      ).updateResourcePrivacy;
    },
    onSuccess: () => refreshAfterOwnPrivacyChange(queryClient),
  });
}

export type ResourceGrant = {
  userId: string;
  status: 'pending' | 'approved' | 'revoked';
  invitedBy: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};
/** The server's page size for the access list (`resourceAccessRequests`). */
const ACCESS_LIST_PAGE_SIZE = 100;
type ResourceKind = 'board' | 'session';

async function requestResourceGrants(
  variables: { kind: ResourceKind; resourceId: string; offset?: number; userIds?: string[] },
  signal: AbortSignal,
): Promise<ResourceGrant[]> {
  return (
    await getHttpClient().request<{ resourceAccessRequests: ResourceGrant[] }>({
      document: GET_RESOURCE_ACCESS_REQUESTS,
      variables,
      signal,
    })
  ).resourceAccessRequests;
}

/**
 * The owner's access list: pending requests first, then members, newest first,
 * a page at a time. A share link lets anyone holding it join, so the list can
 * run past one page.
 */
export function useResourceAccessRequests(kind: ResourceKind, resourceId: string, enabled: boolean) {
  const { data: profile } = useProfile();
  return useInfiniteQuery({
    queryKey: ['resourceAccessRequests', profile?.id, kind, resourceId],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => requestResourceGrants({ kind, resourceId, offset: pageParam }, signal),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < ACCESS_LIST_PAGE_SIZE ? undefined : allPages.reduce((sum, page) => sum + page.length, 0),
    enabled: enabled && !!resourceId,
  });
}

type GrantStatusResult = { data?: ResourceGrant[]; isSuccess: boolean; isError: boolean };

/** Module scope keeps its identity, so `useQueries` can hand back the same value when nothing changed. */
function combineGrantStatuses(results: GrantStatusResult[]) {
  return {
    grants: results.flatMap((result) => result.data ?? []),
    // A page's results are only shown once their grants are known; until then
    // a member would read as someone to invite.
    loadedPages: results.map((result) => result.isSuccess),
    isError: results.some((result) => result.isError),
  };
}

/**
 * The owner's grants for the people on each page of a search, whatever their
 * status, one request per page (pages are 30 people; the server takes 100).
 * Reading them from the access list instead would miss anyone past its first
 * page and offer to invite a member.
 */
export function useResourceGrantStatuses(
  kind: ResourceKind,
  resourceId: string,
  userIdPages: string[][],
  enabled: boolean,
) {
  const { data: profile } = useProfile();
  return useQueries({
    queries: userIdPages.map((userIds) => ({
      queryKey: ['resourceGrantStatuses', profile?.id, kind, resourceId, userIds],
      queryFn: ({ signal }: { signal: AbortSignal }) => requestResourceGrants({ kind, resourceId, userIds }, signal),
      enabled: enabled && !!resourceId && userIds.length > 0,
    })),
    combine: combineGrantStatuses,
  });
}
export type ResourceAccessActionName = keyof typeof RESOURCE_ACTIONS;
const RESOURCE_ACTIONS = {
  request: REQUEST_RESOURCE_ACCESS,
  // The asker takes their own waiting request back (no userId).
  cancel: CANCEL_RESOURCE_ACCESS_REQUEST,
  approve: APPROVE_RESOURCE_ACCESS,
  // The owner says no to a waiting request: not a ban, they can ask again.
  decline: DECLINE_RESOURCE_ACCESS,
  revoke: REVOKE_RESOURCE_ACCESS,
  invite: INVITE_RESOURCE_MEMBER,
};
/** The asker's own actions; every other one is the owner's. */
const ASKER_ACTIONS: ReadonlySet<ResourceAccessActionName> = new Set(['request', 'cancel']);
export function useResourceAccessAction() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      action,
      ...variables
    }: {
      action: keyof typeof RESOURCE_ACTIONS;
      kind: 'board' | 'session';
      resourceId: string;
      userId?: string;
    }) => {
      if (getConnectivitySnapshot().effectiveOffline) {
        throw new Error('Privacy changes require a connection.');
      }
      return getHttpClient().request(RESOURCE_ACTIONS[action], variables);
    },
    onSuccess: (_result, { action }) => {
      // An ask, or taking it back, changes no privacy of the viewer's own: only
      // the lists that show what they asked for. Not awaited, so the caller
      // hears back on the write itself, not on a refetch.
      if (ASKER_ACTIONS.has(action)) {
        void queryClient.invalidateQueries({ queryKey: [FRIENDS_BOARDS_QUERY_KEY] });
        void queryClient.invalidateQueries({ queryKey: ['resourceGrantStatuses'] });
        // The picker's In range card for a friend's board heard over Bluetooth.
        void queryClient.invalidateQueries({ queryKey: [BOARDS_BY_SERIAL_NUMBERS_QUERY_KEY] });
        return;
      }
      return refreshAfterOwnPrivacyChange(queryClient);
    },
  });
}
