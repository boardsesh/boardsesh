// @vitest-environment jsdom
// The Everyone list against a climbLogs server in memory. The list, its rows,
// the chips and the query hooks are the real ones; the native sheet, its
// virtualised list and the comment sheet are stood in.
import type { ReactNode, Ref } from 'react';
import { useImperativeHandle } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

vi.mock('../../../climb-videos/ClimbLogVideos', () => import('../../../../../test/log-videos-stub'));
vi.mock('../use-climber-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('react-native', async () => (await import('./helpers/native-stubs')).reactNative);
vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../Text', async () => (await import('./helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('./helpers/native-stubs')).icon);
// Every row and cell draws one, so this is the list of rows that were drawn.
const drawn = vi.hoisted(() => [] as Array<string | null>);
vi.mock('../../../Avatar', () => ({
  Avatar: ({ name }: { name: string | null }) => {
    drawn.push(name);
    return null;
  },
}));
vi.mock('../../../Button', async () => (await import('./helpers/native-stubs')).button);
vi.mock('../../../PressableSurface', async () => (await import('./helpers/native-stubs')).pressable);
vi.mock('../../../../providers/theme-provider', async () => (await import('./helpers/native-stubs')).theme);
vi.mock('../../../../hooks/use-grade-format', async () => (await import('./helpers/native-stubs')).gradeFormat);
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '1 day ago' }));
vi.mock('../../../../hooks/use-privacy-scoped-state', async () => ({
  usePrivacyScopedState: (await import('react')).useState,
}));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));

type ListProps = {
  data: Array<{ key: string }>;
  renderItem: (info: { item: unknown }) => ReactNode;
  ListHeaderComponent?: ReactNode;
  ListEmptyComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
  contentContainerStyle?: unknown;
  onEndReached: () => void;
};
const list = vi.hoisted(() => ({ props: null as unknown as ListProps }));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: (props: ListProps) => {
    list.props = props;
    return (
      <div data-testid="list">
        {props.ListHeaderComponent}
        {props.data.length === 0 ? props.ListEmptyComponent : null}
        {props.data.map((item) => (
          <div key={item.key}>{props.renderItem({ item })}</div>
        ))}
        {props.ListFooterComponent}
      </div>
    );
  },
}));
const sheet = vi.hoisted(() => ({
  onFullyDismissed: undefined as (() => void) | undefined,
  visible: false,
  underEdge: false,
}));
vi.mock('../../../ModalSheet', () => ({
  ModalSheet: ({
    ref,
    header,
    children,
    visible,
    bodyClearsBottomInset = false,
    onFullyDismissed,
  }: {
    ref?: Ref<unknown>;
    header: ReactNode;
    children: ReactNode;
    visible: boolean;
    bodyClearsBottomInset?: boolean;
    onFullyDismissed?: () => void;
  }) => {
    useImperativeHandle(ref, () => ({ sheetId: 'everyone-sheet' }));
    sheet.onFullyDismissed = onFullyDismissed;
    sheet.visible = visible;
    sheet.underEdge = bodyClearsBottomInset;
    return (
      <section data-testid="everyone-sheet">
        {header}
        {children}
      </section>
    );
  },
}));
vi.mock('../../../SheetTopBar', () => ({
  SheetTopBar: ({
    title,
    subtitle,
    leading,
  }: {
    title: string;
    subtitle?: string;
    leading: { onPress: () => void };
  }) => (
    <header>
      <button type="button" onClick={leading.onPress}>
        Close
      </button>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </header>
  ),
}));
type ThreadProps = {
  target: { log: { uuid: string } } | null;
  parentSheetId?: string;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onSignIn: () => void;
};
const thread = vi.hoisted(() => ({ props: null as unknown as ThreadProps }));
vi.mock('../LogThreadSheet', () => ({
  LogThreadSheet: (props: ThreadProps) => {
    thread.props = props;
    return <aside data-testid="thread">{props.target?.log.uuid}</aside>;
  },
}));

const network = vi.hoisted(() => ({ request: null as unknown as (...args: never[]) => Promise<unknown> }));
vi.mock('../../../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: (...args: never[]) => network.request(...args) }),
}));
const follow = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useVote: () => ({ mutate: vi.fn(), isPending: false }),
  useToggleUserFollow: () => ({ mutate: follow.mutate, isPending: false }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'me' : undefined, isLoading: false }),
}));
const follows = vi.hoisted(() => ({ userIds: [] as string[] }));
vi.mock('../../../../lib/graphql/hooks/use-followed-authors', () => ({
  useFollowedAuthorsSnapshot: () => ({ data: { users: follows.userIds.map((userId) => ({ userId })) } }),
}));
const connectivity = vi.hoisted(() => ({
  snapshot: { effectiveOffline: false, reason: null as 'device_offline' | null },
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => connectivity.snapshot }));

import { patchTickSocial } from '../../../../lib/graphql/hooks/tick-social-cache';
import { resetClimbLogsSupportForTests } from '../../../../lib/graphql/hooks/climb-logs-support';
import { climbLogsQueryKey } from '../../../../lib/graphql/query-keys';
import { EveryoneSheet } from '../EveryoneSheet';
import { createClimbLogsServer, serverLog, type ClimbLogsServer } from './helpers/climb-logs-server';

const climb = { uuid: 'climb-1', name: 'Guessing Games', difficulty: '6b/V4' } as Climb;
let server: ClimbLogsServer;
let client: QueryClient;
type SheetProps = Partial<Parameters<typeof EveryoneSheet>[0]>;

function renderSheet(overrides: SheetProps = {}) {
  const handlers = { onClose: vi.fn(), onOpenProfile: vi.fn(), onSignIn: vi.fn(), leaveClimb: vi.fn() };
  const element = (props: SheetProps) => (
    <QueryClientProvider client={client}>
      <EveryoneSheet visible climb={climb} boardName="kilter" angle={40} isAuthenticated {...handlers} {...props} />
    </QueryClientProvider>
  );
  const view = render(element(overrides));
  return { ...view, ...handlers, update: (props: SheetProps) => view.rerender(element({ ...overrides, ...props })) };
}
const chip = (label: string) => screen.getByRole('button', { name: label });
const isOn = (label: string) => chip(label).getAttribute('aria-pressed') === 'true';
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, `) });
const listed = () =>
  screen
    .getAllByRole('button', { name: /Opens the log/ })
    .map((node) => node.getAttribute('aria-label')?.split(',')[0]);
const reachEnd = () => act(async () => list.props.onEndReached());

beforeEach(() => {
  server = createClimbLogsServer([
    serverLog('Mika', { comment: 'Heel hook.', sharedSends: 41 }),
    serverLog('Sofia'),
    serverLog('Jonas', { sharedSends: 38, angle: 45 }),
    serverLog('Tomas', { comment: 'Harder if you are short.', status: 'attempt' }),
    serverLog('me', { comment: 'My words.' }),
  ]);
  network.request = server.request as unknown as typeof network.request;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  resetClimbLogsSupportForTests();
  follows.userIds = [];
  connectivity.snapshot = { effectiveOffline: false, reason: null };
  follow.mutate.mockReset();
  analytics.track.mockReset();
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('the Everyone list', () => {
  it('opens on everybody with no chip on, notes first, then the rest, each climber once', async () => {
    renderSheet();
    await row('Sofia');
    expect(listed()).toEqual(['Mika', 'Tomas', 'Sofia', 'Jonas']);
    for (const label of ['Like you', 'With notes', 'At 40°', 'Sends']) {
      expect(isOn(label)).toBe(false);
    }
    expect(screen.queryByText('My words.')).toBeNull();
  });

  it('opens on everybody again after it was closed with chips on', async () => {
    const view = renderSheet();
    await row('Mika');
    fireEvent.click(chip('Sends'));
    fireEvent.click(chip('Like you'));
    expect(isOn('Sends')).toBe(true);
    view.update({ visible: false });
    act(() => sheet.onFullyDismissed?.());
    view.update({ visible: true });
    expect(isOn('Sends')).toBe(false);
    expect(isOn('Like you')).toBe(false);
    await row('Sofia');
  });

  it('forgets the chips on another climb', async () => {
    const view = renderSheet();
    await row('Mika');
    fireEvent.click(chip('With notes'));
    view.update({ climb: { ...climb, uuid: 'climb-2' } });
    expect(isOn('With notes')).toBe(false);
    await waitFor(() => expect(server.inputs.some((input) => input.climbUuid === 'climb-2')).toBe(true));
  });

  it('asks the server for what the chips say', async () => {
    renderSheet();
    await row('Mika');
    server.inputs.length = 0;
    fireEvent.click(chip('With notes'));
    fireEvent.click(chip('At 40°'));
    fireEvent.click(chip('Sends'));
    await waitFor(() => expect(listed()).toEqual(['Mika']));
    expect(server.inputs.at(-1)).toMatchObject({ withNotes: true, angle: 40, sendsOnly: true });
  });

  it('says so when the chips match nobody', async () => {
    server.logs = [serverLog('Sofia')];
    renderSheet();
    await row('Sofia');
    fireEvent.click(chip('With notes'));
    expect(await screen.findByText('No logs match these filters.')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await row('Sofia')).not.toBeNull();
    expect(isOn('With notes')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('offers no filters to clear on a climb nobody else has logged', async () => {
    server.logs = [];
    renderSheet();
    expect(await screen.findByText('No one else has logged this yet.')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('draws again only the row a like changed', async () => {
    renderSheet();
    await row('Sofia');
    await row('Jonas');
    await act(async () => {});
    drawn.length = 0;
    await act(async () => patchTickSocial(client, 'log-Mika', { upvotes: 1, userVote: 1 }));
    expect(await screen.findByRole('button', { name: 'Remove like, 1 like' })).not.toBeNull();
    expect(drawn).toEqual(['Mika']);

    drawn.length = 0;
    await act(async () => patchTickSocial(client, 'log-Sofia', { upvotes: 1, userVote: 1 }));
    await waitFor(() => expect(drawn).toEqual(['Sofia']));
  });

  it('puts the count and the climb in the bar, the grade before the name', async () => {
    server.logs = Array.from({ length: 25 }, (_, index) => serverLog(`climber-${index}`));
    renderSheet();
    await row('climber-0');
    expect(screen.getByText('6b/V4 · Guessing Games')).not.toBeNull();
    act(() => {
      client.setQueryData(
        climbLogsQueryKey('me', 'kilter', 'climb-1', { angle: undefined, withNotes: false, sendsOnly: false }),
        { pages: [{ items: [], cursor: null, hasMore: false, climberCount: 2164 }], pageParams: [null] },
      );
    });
    expect(await screen.findByRole('heading', { name: '2,164 climbers' })).not.toBeNull();
  });

  it('runs its rows under the bottom edge of the sheet, with room for the last one', async () => {
    renderSheet();
    await waitFor(() => expect(list.props.data.length).toBeGreaterThan(0));
    expect(sheet.underEdge).toBe(true);
    expect(list.props.contentContainerStyle).toEqual([expect.anything(), { paddingBottom: 16 + 34 }]);
  });

  it('asks for one page per end reach, and runs the notes out before the rest', async () => {
    server.logs = [
      ...Array.from({ length: 25 }, (_, index) => serverLog(`noted-${index}`, { comment: 'Words.' })),
      ...Array.from({ length: 30 }, (_, index) => serverLog(`plain-${index}`)),
    ];
    renderSheet();
    await row('noted-0');
    const pages = () => server.inputs.filter((input) => !input.likeMe).map((input) => [input.withNotes, input.cursor]);
    await act(async () => {});
    expect(pages()).toEqual([[true, null]]);

    await reachEnd();
    await row('noted-24');
    // The last notes page is in, so the first page of everybody follows on its own.
    await waitFor(() =>
      expect(pages()).toEqual([
        [true, null],
        [true, '20'],
        [false, null],
      ]),
    );

    await act(async () => {
      list.props.onEndReached();
      list.props.onEndReached();
    });
    await row('plain-10');
    expect(pages()).toHaveLength(4);
  });

  it('does not ask again on every scroll after a page has failed, only when told to', async () => {
    server.logs = Array.from({ length: 25 }, (_, index) => serverLog(`noted-${index}`, { comment: 'Words.' }));
    renderSheet();
    await row('noted-0');
    server.failing = (input) => input.cursor === '20';
    await reachEnd();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    const sent = server.inputs.length;
    await reachEnd();
    await reachEnd();
    expect(server.inputs).toHaveLength(sent);

    server.failing = () => false;
    fireEvent.click(retry);
    await row('noted-24');
  });

  it('says there is no signal instead of saying nobody logged it', async () => {
    connectivity.snapshot = { effectiveOffline: true, reason: 'device_offline' };
    server.failing = () => true;
    renderSheet();
    expect(await screen.findByText(/saved on your phone/)).not.toBeNull();
    expect(screen.queryByText('No one else has logged this yet.')).toBeNull();
  });
});

describe('climbers like you', () => {
  it('ranks by shared sends, notes first', async () => {
    renderSheet();
    await row('Sofia');
    fireEvent.click(chip('Like you'));
    await waitFor(() => expect(listed()).toEqual(['Mika', 'Jonas']));
    expect(screen.getByText('Most shared sends first')).not.toBeNull();
  });

  it('says so when nobody does', async () => {
    server.logs = [serverLog('Sofia')];
    renderSheet();
    await row('Sofia');
    fireEvent.click(chip('Like you'));
    expect(await screen.findByText('No one here has sent the same climbs as you yet.')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Clear filters' })).not.toBeNull();
  });

  it.each([
    ['signed out', { isAuthenticated: false }],
    ['on a spray wall', { boardName: 'spray' }],
  ])('is not offered %s', async (_label, overrides) => {
    renderSheet(overrides);
    await row('Mika');
    expect(screen.queryByRole('button', { name: 'Like you' })).toBeNull();
    expect(server.inputs.some((input) => input.likeMe)).toBe(false);
  });

  it('is not offered by a server that cannot rank, and the list still loads', async () => {
    server.social = false;
    server.logs = server.logs.map(({ upvotes: _upvotes, sharedSends: _shared, ...older }) => older);
    renderSheet();
    expect(await screen.findByText('Heel hook.')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Like you' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Like, / })).toBeNull();
  });

  it('offers Follow only on a note from somebody who shares sends and is not followed', async () => {
    const view = renderSheet();
    await row('Mika');
    const button = await screen.findByRole('button', { name: 'Follow' });
    fireEvent.click(button);
    expect(follow.mutate).toHaveBeenCalledWith({ userId: 'Mika', isFollowedByMe: false }, expect.anything());

    follows.userIds = ['Mika'];
    view.update({ angle: 45 });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull());
  });
});

describe('a thread opened from inside the list', () => {
  it("is mounted inside the list's sheet, as its child, and leaves the list up when it closes", async () => {
    const { onClose } = renderSheet();
    fireEvent.click(await row('Mika'));

    const threadSheet = screen.getByTestId('thread');
    expect(threadSheet.textContent).toBe('log-Mika');
    expect(screen.getByTestId('everyone-sheet').contains(threadSheet)).toBe(true);
    // The presenter is the list's own native sheet: a sibling would close the list.
    expect(thread.props.parentSheetId).toBe('everyone-sheet');

    act(() => thread.props.onClose());
    expect(screen.getByTestId('thread').textContent).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('counts as opened from the list, with nothing about who or what', async () => {
    renderSheet();
    fireEvent.click(await row('Mika'));
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Climb Log Thread Opened', {
      surface: 'everyone',
      hasNote: true,
    });
  });

  it('takes both sheets down before it opens a profile', async () => {
    const { onClose, onOpenProfile } = renderSheet();
    fireEvent.click(await row('Mika'));
    act(() => thread.props.onOpenProfile('Ada'));

    expect(screen.getByTestId('thread').textContent).toBe('');
    expect(onClose).toHaveBeenCalledOnce();
    // Pushed now, the profile would land under the sheets.
    expect(onOpenProfile).not.toHaveBeenCalled();
    act(() => sheet.onFullyDismissed?.());
    expect(onOpenProfile).toHaveBeenCalledExactlyOnceWith('Ada');
  });

  it('closes with the climb it belongs to', async () => {
    const view = renderSheet();
    fireEvent.click(await row('Mika'));
    view.update({ climb: { ...climb, uuid: 'climb-2' } });
    expect(screen.getByTestId('thread').textContent).toBe('');
    await act(async () => {});
  });

  it('leads a signed-out like to sign-in once the list has gone', async () => {
    const { onSignIn } = renderSheet({ isAuthenticated: false });
    await row('Mika');
    fireEvent.click(screen.getAllByRole('button', { name: /^Like, / })[0]);
    expect(onSignIn).not.toHaveBeenCalled();
    act(() => sheet.onFullyDismissed?.());
    expect(onSignIn).toHaveBeenCalledOnce();
  });
});
