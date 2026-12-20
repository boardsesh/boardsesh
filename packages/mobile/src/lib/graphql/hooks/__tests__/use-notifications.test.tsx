// @vitest-environment jsdom
//
// The cache arithmetic behind the notifications screen. Three things here are
// wrong-by-one if written from memory and invisible in a render test:
//   - the infinite-query offset must count groups ALREADY HELD, not pages × 20;
//   - marking one group read subtracts the count the SERVER marked (a group can
//     hold many rows), not 1;
//   - the grouped query owns the unread count, so the bell settles from the
//     list's own response instead of a second round trip.
//
// Imports the hook file directly rather than the `hooks` barrel — the barrel
// statically reaches react-native's Flow source, which Rolldown's scan refuses
// (same reason `fetch-all-my-boards.test.ts` does).
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { GroupedNotification, GroupedNotificationConnection } from '@boardsesh/shared-schema';
import { parse, visit } from 'graphql';
import {
  GET_NOTIFICATIONS,
  GET_GROUPED_NOTIFICATIONS,
  NOTIFICATION_RECEIVED_SUBSCRIPTION,
  REQUEST_NOTIFICATION,
} from '@boardsesh/graphql/operations/notifications';
import { notificationCopy } from '../../../../components/notifications/notification-copy';
import { sprayImportRoute } from '../../../spray/spray-import-progress';

const requestMock = vi.hoisted(() => vi.fn());

vi.mock('../../client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../use-auth-token', () => ({ useAuthToken: () => ({ data: 'token' }) }));

import {
  GROUPED_NOTIFICATIONS_QUERY_KEY,
  NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY,
  boardAccessAnswerVariables,
  useAnswerBoardAccessRequest,
  useAnswerFollowRequest,
  useGroupedNotifications,
  useRequestNotification,
  nextActorsOffset,
  useMarkAllAsRead,
  useMarkGroupAsRead,
} from '../use-notifications';
import {
  APPROVE_FOLLOW_REQUEST,
  APPROVE_RESOURCE_ACCESS,
  DECLINE_FOLLOW_REQUEST,
  DECLINE_RESOURCE_ACCESS,
} from '@boardsesh/graphql/operations/privacy';

function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, Wrapper };
}

function makeGroup(uuid: string, overrides: Partial<GroupedNotification> = {}): GroupedNotification {
  return {
    uuid,
    type: 'new_follower',
    entityType: null,
    entityId: null,
    actorCount: 1,
    actors: [],
    commentBody: null,
    climbName: null,
    climbUuid: null,
    boardType: null,
    proposalUuid: null,
    setterUsername: null,
    gymName: null,
    isRead: false,
    createdAt: '2026-08-14T10:00:00.000Z',
    ...overrides,
  } as GroupedNotification;
}

/** A page whose group count is deliberately SHORT of the 20-row limit, so
 *  "offset += groups received" is distinguishable from "offset = page × 20". */
function makeConnection(groupCount: number, hasMore: boolean, unreadCount = 0): GroupedNotificationConnection {
  return {
    groups: Array.from({ length: groupCount }, (_, index) => makeGroup(`group-${index}`)),
    totalCount: 50,
    unreadCount,
    hasMore,
  } as GroupedNotificationConnection;
}

beforeEach(() => {
  requestMock.mockReset();
});

describe('useGroupedNotifications', () => {
  it('does not refetch cached notification pages while hidden and catches up on focus', async () => {
    requestMock.mockResolvedValue({ groupedNotifications: makeConnection(3, false, 7) });
    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [makeConnection(3, false, 4)],
      pageParams: [0],
    });
    const hook = renderHook(({ focused }) => useGroupedNotifications(focused), {
      wrapper: Wrapper,
      initialProps: { focused: false },
    });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    });
    expect(requestMock).not.toHaveBeenCalled();
    hook.rerender({ focused: true });
    await waitFor(() => expect(requestMock).toHaveBeenCalledOnce());
    await waitFor(() => expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(7));
    hook.unmount();
    queryClient.clear();
  });

  it('requests the completed wall and exact review target over the actual query document', async () => {
    const completed = makeGroup('completed-detection', {
      type: 'spray_wall_detection_completed',
      actorCount: 0,
      sprayWallName: 'Garage wall',
      sprayWallUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      sprayVersionId: '42',
      sprayResetOfWallUuid: '11111111-2222-4333-8444-555555555555',
    });
    requestMock.mockResolvedValue({
      groupedNotifications: { groups: [completed], totalCount: 1, unreadCount: 1, hasMore: false },
    });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useGroupedNotifications(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(requestMock.mock.calls[0][0]).toBe(GET_GROUPED_NOTIFICATIONS);
    const fetched = result.current.data!.pages[0].groups[0];
    expect(notificationCopy(fetched, '')).toEqual({
      textI18nKey: 'items.sprayWallReady',
      params: { wall: 'Garage wall' },
    });
    expect(
      sprayImportRoute({
        wallUuid: fetched.sprayWallUuid!,
        versionId: fetched.sprayVersionId!,
        resetOfWallUuid: fetched.sprayResetOfWallUuid ?? null,
      }),
    ).toEqual({
      pathname: '/boards/spray/new',
      params: { resetOf: '11111111-2222-4333-8444-555555555555' },
    });
  });

  it('offsets the next page by the groups already held, not by the page size', async () => {
    requestMock
      .mockResolvedValueOnce({ groupedNotifications: makeConnection(12, true) })
      .mockResolvedValueOnce({ groupedNotifications: makeConnection(8, false) });

    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useGroupedNotifications(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(requestMock.mock.calls[0][1]).toEqual({ limit: 20, offset: 0 });

    await act(async () => {
      await result.current.fetchNextPage();
    });

    // 12 groups came back, so the second page starts at 12 — not at 20.
    expect(requestMock.mock.calls[1][1]).toEqual({ limit: 20, offset: 12 });
  });

  it('stops paginating once the server clears hasMore', async () => {
    requestMock.mockResolvedValue({ groupedNotifications: makeConnection(5, false) });

    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useGroupedNotifications(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('publishes the unread count from the list response', async () => {
    requestMock.mockResolvedValue({ groupedNotifications: makeConnection(3, false, 7) });

    const { queryClient, Wrapper } = makeWrapper();
    const { result } = renderHook(() => useGroupedNotifications(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // The bell reads this key, so it settles without its own request.
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(7);
  });
});

describe('notification transport review targets', () => {
  it.each([
    ['individual feed', GET_NOTIFICATIONS, 'notifications'],
    ['grouped feed', GET_GROUPED_NOTIFICATIONS, 'groups'],
    ['live completion event', NOTIFICATION_RECEIVED_SUBSCRIPTION, 'notification'],
  ])('selects wall copy and exact draft routing fields in the %s', (_surface, document, responseField) => {
    let selectedFields: string[] = [];
    visit(parse(document), {
      Field(field) {
        if (field.name.value !== responseField || !field.selectionSet) {
          return;
        }
        const names = field.selectionSet.selections.flatMap((selection) =>
          selection.kind === 'Field' ? [selection.name.value] : [],
        );
        if (names.includes('uuid')) {
          selectedFields = names;
        }
      },
    });
    expect(selectedFields).toEqual(
      expect.arrayContaining(['sprayWallName', 'sprayWallUuid', 'sprayVersionId', 'sprayResetOfWallUuid']),
    );
  });
});

describe('useMarkGroupAsRead', () => {
  it('marks a targeted ask read when its board group is tapped, leaving other requests alone', async () => {
    requestMock.mockResolvedValue({ markGroupNotificationsRead: 2 });
    const { queryClient, Wrapper } = makeWrapper();
    const target = makeGroup('request-one', {
      type: 'board_access_requested',
      entityType: 'board',
      entityId: 'board-one',
    });
    const other = makeGroup('request-two', {
      type: 'board_access_requested',
      entityType: 'board',
      entityId: 'board-two',
    });
    queryClient.setQueryData(['notifications', 'request', target.uuid], target);
    queryClient.setQueryData(['notifications', 'request', other.uuid], other);
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [{ groups: [{ ...target, uuid: 'latest-board-group', actorCount: 2 }, other], hasMore: false }],
      pageParams: [0],
    });
    const { result } = renderHook(() => useMarkGroupAsRead(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(target);
    });
    expect(queryClient.getQueryData(['notifications', 'request', target.uuid])).toMatchObject({ isRead: true });
    expect(queryClient.getQueryData(['notifications', 'request', other.uuid])).toMatchObject({ isRead: false });
    expect(
      queryClient
        .getQueryData<{ pages: GroupedNotificationConnection[] }>(GROUPED_NOTIFICATIONS_QUERY_KEY)
        ?.pages[0].groups.map((group) => group.isRead),
    ).toEqual([true, false]);
  });
  it('flips only the tapped group and subtracts the server-reported count', async () => {
    requestMock.mockResolvedValue({ markGroupNotificationsRead: 3 });

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 10);
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [
        {
          groups: [makeGroup('a', { entityId: 'a' }), makeGroup('b', { entityId: 'b' })],
          totalCount: 2,
          unreadCount: 10,
          hasMore: false,
        },
      ],
      pageParams: [0],
    });

    const { result } = renderHook(() => useMarkGroupAsRead(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(makeGroup('a', { entityId: 'a' }));
    });

    const cached = queryClient.getQueryData<{ pages: GroupedNotificationConnection[] }>(
      GROUPED_NOTIFICATIONS_QUERY_KEY,
    );
    expect(cached?.pages[0].groups.map((group) => group.isRead)).toEqual([true, false]);
    // A group can hold several notification rows — the badge drops by 3, not 1.
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(7);
  });

  it('never drives the unread count below zero', async () => {
    requestMock.mockResolvedValue({ markGroupNotificationsRead: 5 });

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 2);

    const { result } = renderHook(() => useMarkGroupAsRead(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(makeGroup('a'));
    });

    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(0);
  });

  it('sends the group identity the server groups by', async () => {
    requestMock.mockResolvedValue({ markGroupNotificationsRead: 1 });

    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useMarkGroupAsRead(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(makeGroup('a', { type: 'comment_on_tick', entityType: 'tick', entityId: 'T1' }));
    });

    expect(requestMock.mock.calls[0][1]).toEqual({ type: 'comment_on_tick', entityType: 'tick', entityId: 'T1' });
  });
});

describe('useAnswerFollowRequest', () => {
  const request = (uuid: string, isRead = false) =>
    makeGroup(uuid, {
      type: 'follow_request',
      entityId: `requester-${uuid}`,
      actors: [{ id: `requester-${uuid}`, displayName: 'Jo', avatarUrl: null }],
      isRead,
    });

  it('approves the requester and drops the answered row and its unread mark', async () => {
    requestMock.mockResolvedValue({ approveFollowRequest: true });

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 4);
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [{ groups: [request('a'), makeGroup('b')], totalCount: 2, unreadCount: 4, hasMore: false }],
      pageParams: [0],
    });

    const { result } = renderHook(() => useAnswerFollowRequest(), { wrapper: Wrapper });
    await act(async () => {
      await result.current({ notification: request('a'), answer: 'approve' });
    });

    expect(requestMock).toHaveBeenCalledWith(APPROVE_FOLLOW_REQUEST, { userId: 'requester-a' });
    const cached = queryClient.getQueryData<{ pages: GroupedNotificationConnection[] }>(
      GROUPED_NOTIFICATIONS_QUERY_KEY,
    );
    expect(cached?.pages[0].groups.map((group) => group.uuid)).toEqual(['b']);
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(3);
  });

  it('refreshes follower lists and profiles after an approval, but not after a decline', async () => {
    requestMock.mockResolvedValue({ approveFollowRequest: true });
    const { queryClient, Wrapper } = makeWrapper();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useAnswerFollowRequest(), { wrapper: Wrapper });

    await act(async () => {
      await result.current({ notification: request('a'), answer: 'approve' });
    });
    const approvedKeys = invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    expect(approvedKeys).toEqual(
      expect.arrayContaining([
        'privacyFollowRequests',
        'followers',
        'following',
        'publicProfile',
        'privacyRelationship',
      ]),
    );

    invalidate.mockClear();
    await act(async () => {
      await result.current({ notification: request('b'), answer: 'decline' });
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toEqual(['privacyFollowRequests']);
  });

  it('declines without touching the badge for a row already read', async () => {
    requestMock.mockResolvedValue({ declineFollowRequest: true });

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 2);

    const { result } = renderHook(() => useAnswerFollowRequest(), { wrapper: Wrapper });
    await act(async () => {
      await result.current({ notification: request('a', true), answer: 'decline' });
    });

    expect(requestMock).toHaveBeenCalledWith(DECLINE_FOLLOW_REQUEST, { userId: 'requester-a' });
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(2);
  });

  it('keeps the row when the server refuses', async () => {
    requestMock.mockRejectedValue(new Error('offline'));

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [{ groups: [request('a')], totalCount: 1, unreadCount: 1, hasMore: false }],
      pageParams: [0],
    });

    const { result } = renderHook(() => useAnswerFollowRequest(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current({ notification: request('a'), answer: 'approve' })).rejects.toThrow('offline');
    });

    const cached = queryClient.getQueryData<{ pages: GroupedNotificationConnection[] }>(
      GROUPED_NOTIFICATIONS_QUERY_KEY,
    );
    expect(cached?.pages[0].groups.map((group) => group.uuid)).toEqual(['a']);
  });
});

// The owner's "Kim wants to climb on your board" row: one board per group,
// answered for the one climber it names.
describe('useAnswerBoardAccessRequest', () => {
  const asked = (uuid: string, overrides: Partial<GroupedNotification> = {}) =>
    makeGroup(uuid, {
      type: 'board_access_requested',
      entityType: 'board',
      entityId: `board-${uuid}`,
      actorCount: 1,
      actors: [{ id: 'climber-1', displayName: 'Kim', avatarUrl: null }],
      ...overrides,
    } as Partial<GroupedNotification>);

  it('answers only a row naming one climber on one board', () => {
    expect(boardAccessAnswerVariables(asked('a'))).toEqual({
      kind: 'board',
      resourceId: 'board-a',
      userId: 'climber-1',
    });
    expect(boardAccessAnswerVariables(asked('a', { actorCount: 3 }))).toBeNull();
    expect(boardAccessAnswerVariables(asked('a', { entityId: null }))).toBeNull();
    expect(boardAccessAnswerVariables(makeGroup('a', { type: 'follow_request' }))).toBeNull();
  });

  it('approves the climber for the board and drops the row and its unread mark', async () => {
    requestMock.mockResolvedValue({ approveResourceAccess: true });
    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 2);
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [{ groups: [asked('a'), makeGroup('b')], totalCount: 2, unreadCount: 2, hasMore: false }],
      pageParams: [0],
    });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useAnswerBoardAccessRequest(), { wrapper: Wrapper });
    await act(async () => {
      await result.current({ notification: asked('a'), answer: 'approve' });
    });

    expect(requestMock).toHaveBeenCalledWith(APPROVE_RESOURCE_ACCESS, {
      kind: 'board',
      resourceId: 'board-a',
      userId: 'climber-1',
    });
    const cached = queryClient.getQueryData<{ pages: GroupedNotificationConnection[] }>(
      GROUPED_NOTIFICATIONS_QUERY_KEY,
    );
    expect(cached?.pages[0].groups.map((group) => group.uuid)).toEqual(['b']);
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(1);
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toContain('resourceAccessRequests');
  });

  it('declines with the same climber and board', async () => {
    requestMock.mockResolvedValue({ declineResourceAccess: true });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAnswerBoardAccessRequest(), { wrapper: Wrapper });
    await act(async () => {
      await result.current({ notification: asked('a'), answer: 'decline' });
    });
    expect(requestMock).toHaveBeenCalledWith(DECLINE_RESOURCE_ACCESS, {
      kind: 'board',
      resourceId: 'board-a',
      userId: 'climber-1',
    });
  });

  it('refuses a grouped row without asking the server', async () => {
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useAnswerBoardAccessRequest(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current({ notification: asked('a', { actorCount: 2 }), answer: 'approve' }),
      ).rejects.toThrow();
    });
    expect(requestMock).not.toHaveBeenCalled();
  });
});

describe('useRequestNotification', () => {
  const notificationUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  it('reads one pending request directly, independent of inbox pagination', async () => {
    const target = makeGroup(notificationUuid, { type: 'follow_request', entityId: 'asker' });
    requestMock.mockResolvedValue({ requestNotification: target });
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useRequestNotification(notificationUuid), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual(target));
    expect(requestMock).toHaveBeenCalledExactlyOnceWith(REQUEST_NOTIFICATION, { notificationUuid });
  });

  it.each([undefined, '../settings', 'not-a-uuid'])('does not fetch an invalid request identifier %s', (uuid) => {
    const { Wrapper } = makeWrapper();
    renderHook(() => useRequestNotification(uuid), { wrapper: Wrapper });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('parks the targeted read while the inbox is hidden', () => {
    const { Wrapper } = makeWrapper();
    renderHook(() => useRequestNotification(notificationUuid, false), { wrapper: Wrapper });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('does not resurrect an answered request from an older read still in flight', async () => {
    const target = makeGroup(notificationUuid, { type: 'follow_request', entityId: 'asker' });
    let finishRead: ((response: { requestNotification: GroupedNotification }) => void) | undefined;
    const waitingRead = new Promise<{ requestNotification: GroupedNotification }>((resolve) => {
      finishRead = resolve;
    });
    requestMock.mockImplementation((document: string) =>
      document === REQUEST_NOTIFICATION ? waitingRead : Promise.resolve({ declineFollowRequest: true }),
    );
    const { queryClient, Wrapper } = makeWrapper();
    const queryKey = ['notifications', 'request', notificationUuid];
    queryClient.setQueryData(queryKey, target);
    const { result } = renderHook(
      () => ({ request: useRequestNotification(notificationUuid), answer: useAnswerFollowRequest() }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith(REQUEST_NOTIFICATION, { notificationUuid }));
    await act(async () => {
      await result.current.answer({ notification: target, answer: 'decline' });
      finishRead?.({ requestNotification: target });
      await waitingRead;
    });
    expect(queryClient.getQueryData(queryKey)).toBeNull();
  });

  it.each(['follow_request', 'board_access_requested'] as const)(
    'clears the targeted %s row immediately after answering',
    async (type) => {
      const target = makeGroup(notificationUuid, {
        type,
        actorCount: 1,
        actors: [{ id: 'asker', displayName: 'Kim' }],
        entityId: type === 'follow_request' ? 'asker' : 'board-uuid',
        entityType: type === 'follow_request' ? null : 'board',
      });
      requestMock.mockResolvedValue({});
      const { queryClient, Wrapper } = makeWrapper();
      const queryKey = ['notifications', 'request', notificationUuid];
      queryClient.setQueryData(queryKey, target);
      const { result } = renderHook(
        () => ({ follow: useAnswerFollowRequest(), board: useAnswerBoardAccessRequest() }),
        { wrapper: Wrapper },
      );
      await act(async () => {
        await result.current[type === 'follow_request' ? 'follow' : 'board']({
          notification: target,
          answer: 'decline',
        });
      });
      expect(queryClient.getQueryData(queryKey)).toBeNull();
    },
  );
});

describe('useMarkAllAsRead', () => {
  it('flips every loaded group across every page and zeroes the badge', async () => {
    requestMock.mockResolvedValue({ markAllNotificationsRead: true });

    const { queryClient, Wrapper } = makeWrapper();
    queryClient.setQueryData(['notifications', 'request', 'ask-one'], makeGroup('ask-one'));
    queryClient.setQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY, 9);
    queryClient.setQueryData(GROUPED_NOTIFICATIONS_QUERY_KEY, {
      pages: [
        { groups: [makeGroup('a')], totalCount: 3, unreadCount: 9, hasMore: true },
        { groups: [makeGroup('b'), makeGroup('c')], totalCount: 3, unreadCount: 9, hasMore: false },
      ],
      pageParams: [0, 1],
    });

    const { result } = renderHook(() => useMarkAllAsRead(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync();
    });

    const cached = queryClient.getQueryData<{ pages: GroupedNotificationConnection[] }>(
      GROUPED_NOTIFICATIONS_QUERY_KEY,
    );
    expect(cached?.pages.flatMap((page) => page.groups).every((group) => group.isRead)).toBe(true);
    expect(queryClient.getQueryData(NOTIFICATIONS_UNREAD_COUNT_QUERY_KEY)).toBe(0);
    expect(queryClient.getQueryData(['notifications', 'request', 'ask-one'])).toMatchObject({ isRead: true });
  });
});

describe('nextActorsOffset', () => {
  const page = (count: number, hasMore: boolean) => ({ users: Array.from({ length: count }), hasMore });

  it('offsets by the actors already held, not by pages × page size', () => {
    // 30 then 30: the second page must ask for 60, and a partial last page must
    // not overshoot — pages × 30 would.
    expect(nextActorsOffset(page(30, true), [page(30, true)])).toBe(30);
    expect(nextActorsOffset(page(30, true), [page(30, true), page(30, true)])).toBe(60);
    expect(nextActorsOffset(page(7, true), [page(30, true), page(7, true)])).toBe(37);
  });

  it('stops when the server says there is no more', () => {
    expect(nextActorsOffset(page(30, false), [page(30, false)])).toBeUndefined();
  });

  it('stops on an empty page even when the server still says hasMore', () => {
    // The stuck-offset case: a page that contributes nothing leaves the offset
    // where it was, so the next fetch asks for the same window forever.
    expect(nextActorsOffset(page(0, true), [page(30, true), page(0, true)])).toBeUndefined();
  });
});
