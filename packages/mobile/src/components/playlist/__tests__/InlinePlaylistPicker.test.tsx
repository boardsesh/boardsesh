// @vitest-environment jsdom
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';

const playlistContext = vi.hoisted(() => ({
  playlists: [] as Playlist[],
  addToPlaylist: vi.fn(),
  removeFromPlaylist: vi.fn(),
  createPlaylist: vi.fn(),
  isLoading: false,
  isAuthenticated: true,
}));
const qstate = vi.hoisted(() => ({ data: [] as string[] | undefined, loading: false }));
const membershipOverridesState = vi.hoisted(() => ({
  data: {
    revision: 0,
    byPlaylistUuid: {} as Record<string, { isMember: boolean; revision: number; pending: boolean }>,
    activeMutationOwnersByPlaylistUuid: {} as Record<string, object>,
  },
}));
const queryClientMock = vi.hoisted(() => ({
  getQueryData: vi.fn((queryKey: readonly unknown[]): unknown =>
    queryKey[0] === 'playlistsForClimb'
      ? qstate.data === undefined
        ? undefined
        : {
            playlistUuids: qstate.data,
            overrideRevisionAtFetchStart: 0,
            pendingOverrideRevisionsAtFetchStart: {},
          }
      : membershipOverridesState.data,
  ),
  setQueryData: vi.fn((queryKey: readonly unknown[], nextValue: unknown) => {
    if (
      queryKey[0] === 'playlistsForClimb' &&
      typeof nextValue === 'object' &&
      nextValue !== null &&
      'playlistUuids' in nextValue
    ) {
      qstate.data = (nextValue as { playlistUuids: string[] }).playlistUuids;
    } else if (queryKey[0] === 'playlistMembershipOverrides' && typeof nextValue === 'object' && nextValue !== null) {
      membershipOverridesState.data = nextValue as typeof membershipOverridesState.data;
    }
  }),
  cancelQueries: vi.fn(async () => {}),
}));
const membershipStore = vi.hoisted(() => ({
  getMembershipsForClimb: vi.fn((_climbUuid: string): ReadonlySet<string> => new Set()),
  setMembershipForClimb: vi.fn(),
}));
const showToast = vi.hoisted(() => vi.fn());
const layoutCapture = vi.hoisted(() => ({
  onHeaderLayout: undefined as ((event: { nativeEvent: { layout: { height: number } } }) => void) | undefined,
}));

function serializeStyle(style: unknown): string {
  return JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean)));
}

const reportHandledError = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({
  ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
  View: ({
    children,
    style,
    onLayout,
  }: {
    children?: ReactNode;
    style?: unknown;
    onLayout?: typeof layoutCapture.onHeaderLayout;
  }) => {
    if (onLayout) layoutCapture.onHeaderLayout = onLayout;
    return createElement('div', { 'data-style': serializeStyle(style) }, children);
  },
  ScrollView: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-scroll-view': 'true', 'data-style': serializeStyle(style) }, children),
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
    style,
  }: {
    data?: readonly Playlist[];
    renderItem?: (info: { item: Playlist; index: number }) => ReactNode;
    keyExtractor?: (item: Playlist, index: number) => string;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    style?: unknown;
  }) =>
    createElement(
      'div',
      { 'data-flat-list': 'true', 'data-style': serializeStyle(style) },
      ListHeaderComponent,
      data && data.length > 0
        ? data.map((item, index) =>
            createElement(
              'div',
              { key: keyExtractor ? keyExtractor(item, index) : index },
              renderItem?.({ item, index }),
            ),
          )
        : ListEmptyComponent,
    ),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
}));

// Interpolating values into the key keeps the named-toast copy assertable without
// pulling in a real i18n instance.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? `${key}:${Object.entries(values)
            .map(([name, value]) => `${name}=${String(value)}`)
            .join(',')}`
        : key,
  }),
}));

vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError }));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: (options: { queryKey: readonly unknown[] }) =>
    options.queryKey[0] === 'playlistMembershipOverrides'
      ? { data: membershipOverridesState.data }
      : {
          data:
            qstate.data === undefined
              ? undefined
              : {
                  playlistUuids: qstate.data,
                  overrideRevisionAtFetchStart: 0,
                  pendingOverrideRevisionsAtFetchStart: {},
                },
          isLoading: qstate.loading,
          isError: false,
        },
  useQueryClient: () => queryClientMock,
}));

vi.mock('../../../lib/graphql/offline-request', () => ({ offlineAwareRequest: vi.fn() }));
vi.mock('@boardsesh/graphql/operations/playlists', () => ({ GET_PLAYLISTS_FOR_CLIMB: 'GET_PLAYLISTS_FOR_CLIMB' }));
vi.mock('@boardsesh/climb-actions', () => ({ playlistMembershipStore: membershipStore }));
// The store-seed hook — the picker uses it as an instant fallback for checkmarks.
vi.mock('../../../hooks/use-climb-playlist-memberships', () => ({
  useClimbPlaylistMemberships: () => new Set<string>(),
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: vi.fn() }) }));

vi.mock('../../../providers/playlists-provider', () => ({
  usePlaylistsContext: () => playlistContext,
}));

vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    brandColors: { primary: '#6D28D9' },
    systemColors: {
      accent: '#6D28D9',
      fill: '#eeeeee',
      label: '#000',
      secondaryLabel: '#555',
      tertiaryLabel: '#999',
      separator: '#ccc',
      error: '#f00',
    },
  }),
}));

vi.mock('../../../theme/ios-colors', () => ({
  iosSystemColors: { white: '#fff', systemRed: '#f00', systemGray: '#8E8E93' },
}));

vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  borderRadius: { full: 9999, md: 8 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 10: 40 },
}));

vi.mock('../../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('span', { 'data-icon': name }),
}));

// The native Button is a platform-split @expo/ui tree; render its contract
// (variant, loading, disabled) so the create form's button choice is assertable.
vi.mock('../../Button', () => ({
  Button: ({
    title,
    onPress,
    accessibilityLabel,
    variant,
    loading,
    disabled,
  }: {
    title: string;
    onPress: () => void;
    accessibilityLabel?: string;
    variant?: string;
    loading?: boolean;
    disabled?: boolean;
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        'aria-label': accessibilityLabel ?? title,
        'data-variant': variant ?? 'filled',
        'data-loading': loading ? 'true' : 'false',
        disabled,
      },
      title,
    ),
}));

vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));

vi.mock('../../ListRow', () => ({
  ListRow: ({
    title,
    onPress,
    trailing,
    accessibilityHint,
  }: {
    title: string;
    onPress?: () => void;
    trailing?: ReactNode;
    accessibilityHint?: string;
  }) =>
    createElement('button', { onClick: onPress, 'aria-label': title, 'data-hint': accessibilityHint }, title, trailing),
}));

// The audience hook and its caption have their own tests; here they stand in for
// "the account's default audience", which the create must send.
const createAudience = vi.hoisted(() => ({
  publication: { audience: 'public', privacyRevision: 7 } as
    | { audience: 'public' | 'followers' | 'only_me'; privacyRevision: number }
    | undefined,
}));
vi.mock('../use-playlist-create-audience', () => ({
  usePlaylistCreateAudience: () => ({
    loading: false,
    canChange: true,
    audience: createAudience.publication?.audience ?? 'only_me',
    options: ['public', 'followers', 'only_me'],
    chooseAudience: vi.fn(),
    confirmPublic: false,
    revisionChanged: false,
    publication: createAudience.publication,
    enabled: true,
  }),
}));
vi.mock('../PlaylistAudienceCaption', () => ({
  PlaylistAudienceCaption: ({ board }: { board: { boardType: string; layoutId: number } }) =>
    createElement('span', { 'data-testid': 'audience-caption' }, `${board.boardType}-${board.layoutId}`),
}));

import { InlinePlaylistPicker } from '../InlinePlaylistPicker';

const climb = { uuid: 'climb-1', name: 'Big Move', frames: '' } as Climb;

const basePlaylist = {
  id: 'p-1',
  uuid: 'p-1',
  name: 'Hard Crimps',
  climbCount: 3,
  isPublic: false,
  boardType: 'kilter',
  layoutId: 1,
  followerCount: 0,
  isFollowedByMe: false,
  isPinnedByMe: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} satisfies Playlist;

function makePlaylist(uuid: string, name: string): Playlist {
  return { ...basePlaylist, id: uuid, uuid, name };
}

// A trivial injected text input so the component stays presentation-agnostic.
function NameInput(props: { value?: string; onChangeText?: (text: string) => void }) {
  return createElement('input', {
    'aria-label': 'name-input',
    value: props.value ?? '',
    onChange: (event: { target: { value: string } }) => props.onChangeText?.(event.target.value),
  });
}

function renderPicker(
  onBack?: () => void,
  onDetachedFailure?: (message: string) => void,
  climbOverride?: Climb,
  angle = 40,
) {
  return render(
    <InlinePlaylistPicker
      climb={climbOverride ?? climb}
      angle={angle}
      boardName="kilter"
      layoutId={1}
      TextInputComponent={NameInput as never}
      onBack={onBack}
      onDetachedFailure={onDetachedFailure}
    />,
  );
}

function hasCheck(button: HTMLElement): boolean {
  return !!button.querySelector('[data-icon="check.small"]');
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('InlinePlaylistPicker', () => {
  beforeEach(() => {
    playlistContext.playlists = [];
    playlistContext.isLoading = false;
    playlistContext.isAuthenticated = true;
    playlistContext.addToPlaylist.mockReset().mockResolvedValue(undefined);
    playlistContext.removeFromPlaylist.mockReset().mockResolvedValue(undefined);
    playlistContext.createPlaylist.mockReset();
    qstate.data = [];
    qstate.loading = false;
    membershipOverridesState.data = { revision: 0, byPlaylistUuid: {}, activeMutationOwnersByPlaylistUuid: {} };
    queryClientMock.getQueryData.mockClear();
    queryClientMock.setQueryData.mockClear();
    queryClientMock.cancelQueries.mockClear();
    membershipStore.getMembershipsForClimb.mockReset().mockReturnValue(new Set());
    membershipStore.setMembershipForClimb.mockReset();
    showToast.mockReset();
    reportHandledError.mockReset();
    createAudience.publication = { audience: 'public', privacyRevision: 7 };
  });

  it('shows the sign-in blurb and no create button when signed out', () => {
    playlistContext.isAuthenticated = false;
    const { queryByLabelText, getByText } = renderPicker();
    expect(queryByLabelText('actions.playlist.popover.createNew')).toBeNull();
    expect(getByText('actions.playlist.popover.signInBlurb')).not.toBeNull();
  });

  it('shows the empty state and a create button when authed with no playlists', () => {
    const { getByText, getByLabelText } = renderPicker();
    expect(getByText('actions.playlist.popover.empty')).not.toBeNull();
    expect(getByLabelText('actions.playlist.popover.createNew')).not.toBeNull();
  });

  it('renders rows sorted by name with a checkmark only on member playlists', () => {
    playlistContext.playlists = [makePlaylist('p-b', 'banana'), makePlaylist('p-a', 'Apple')];
    qstate.data = ['p-a'];
    const { getByLabelText } = renderPicker();
    // 'Apple' is a member (checkmark), 'banana' is not.
    expect(hasCheck(getByLabelText('Apple'))).toBe(true);
    expect(hasCheck(getByLabelText('banana'))).toBe(false);
    expect(getByLabelText('Apple').getAttribute('data-hint')).toBe('actions.playlist.toast.removed');
    expect(getByLabelText('banana').getAttribute('data-hint')).toBe('actions.playlist.toast.added');
  });

  // #4224: the provider's `playlists` spans every board the user has
  // playlists on; the picker (default props: boardName="kilter", layoutId=1)
  // must only offer playlists for the climb's own board+layout.
  it('never renders a playlist from a different board or layout as a row', () => {
    playlistContext.playlists = [
      makePlaylist('p-kilter', 'Kilter warmups'),
      { ...basePlaylist, id: 'p-tension', uuid: 'p-tension', name: 'Tension crimps', boardType: 'tension' },
      { ...basePlaylist, id: 'p-other-layout', uuid: 'p-other-layout', name: 'Other layout', layoutId: 2 },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker();
    expect(getByLabelText('Kilter warmups')).not.toBeNull();
    expect(queryByLabelText('Tension crimps')).toBeNull();
    expect(queryByLabelText('Other layout')).toBeNull();
  });

  // A layout-less playlist (Aurora/Kilter-synced circuit) belongs to the whole
  // board — the backend's own board-scoped queries match `layout_id IS NULL`,
  // so the picker keeps offering it rather than hiding the climber's circuits.
  it('still offers a layout-less playlist on the matching board', () => {
    playlistContext.playlists = [
      { ...basePlaylist, id: 'p-circuit', uuid: 'p-circuit', name: 'Aurora circuit', layoutId: null },
      {
        ...basePlaylist,
        id: 'p-other-board-circuit',
        uuid: 'p-other-board-circuit',
        name: 'Tension circuit',
        boardType: 'tension',
        layoutId: null,
      },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker();
    expect(getByLabelText('Aurora circuit')).not.toBeNull();
    expect(queryByLabelText('Tension circuit')).toBeNull();
  });

  // #4015 follow-up. The host props are the board the SURFACE is rendering on,
  // which is not the climb's board on a cross-board preview (PlayDrawer opens
  // the reaction menu with no board override, so a Tension climb previewed
  // while the stored active board is Kilter lands here as boardName="kilter").
  // The server guards the add on the climb's own board, so keying the list on
  // the host offered Kilter playlists that the add then hard-failed.
  it('offers the climbs own board when the climb disagrees with the host board', () => {
    const tensionClimb = { ...climb, boardType: 'tension', layoutId: 10 } as Climb;
    playlistContext.playlists = [
      makePlaylist('p-kilter', 'Kilter warmups'),
      {
        ...basePlaylist,
        id: 'p-tension',
        uuid: 'p-tension',
        name: 'Tension crimps',
        boardType: 'tension',
        layoutId: 10,
      },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker(undefined, undefined, tensionClimb);
    expect(getByLabelText('Tension crimps')).not.toBeNull();
    expect(queryByLabelText('Kilter warmups')).toBeNull();
  });

  // Same divergence within one board: a Kilter climb on layout 8 reached while
  // the host renders layout 1 must be offered its own layout's playlists.
  it('offers the climbs own layout when only the layout disagrees', () => {
    const layout8Climb = { ...climb, boardType: 'kilter', layoutId: 8 } as Climb;
    playlistContext.playlists = [
      makePlaylist('p-layout-1', 'Layout one'),
      { ...basePlaylist, id: 'p-layout-8', uuid: 'p-layout-8', name: 'Layout eight', layoutId: 8 },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker(undefined, undefined, layout8Climb);
    expect(getByLabelText('Layout eight')).not.toBeNull();
    expect(queryByLabelText('Layout one')).toBeNull();
  });

  it('creates a new playlist on the climbs board, not the host board', async () => {
    const tensionClimb = { ...climb, boardType: 'tension', layoutId: 10, angle: 35 } as Climb;
    const created = { ...basePlaylist, id: 'p-new', uuid: 'p-new', name: 'Tension proj', boardType: 'tension' };
    playlistContext.createPlaylist.mockResolvedValueOnce(created);
    const { getByLabelText } = renderPicker(undefined, undefined, tensionClimb, 35);

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Tension proj' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => {
      expect(playlistContext.createPlaylist).toHaveBeenCalledWith(
        'Tension proj',
        undefined,
        undefined,
        undefined,
        { boardType: 'tension', layoutId: 10 },
        { audience: 'public', privacyRevision: 7 },
      );
    });
    await waitFor(() => {
      expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-new', 'climb-1', 35);
    });
  });

  // The shape that used to slip through: a subscription queue payload carries
  // `boardType` but a null `layoutId` (toClimbQueueItem), and the queue sheet
  // opens the reaction menu with no board override. Pairing the climb's board
  // with the host's layout id would describe a board nobody has — layout ids are
  // per-board — so the layout stays unknown and the board alone does the filtering.
  it('offers every playlist on the climbs board when its layout is unknown', () => {
    const tensionClimb = { ...climb, boardType: 'tension' } as Climb;
    playlistContext.playlists = [
      makePlaylist('p-kilter', 'Kilter warmups'),
      {
        ...basePlaylist,
        id: 'p-tension',
        uuid: 'p-tension',
        name: 'Tension crimps',
        boardType: 'tension',
        layoutId: 10,
      },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker(undefined, undefined, tensionClimb);
    // Not hidden behind the host's Kilter layout 1, which is what the climb
    // would have inherited.
    expect(getByLabelText('Tension crimps')).not.toBeNull();
    expect(queryByLabelText('Kilter warmups')).toBeNull();
  });

  // Creating one would have to pin it to a layout, and the only one on hand is
  // the host's — on the wrong board. That row could never be added to, by this
  // climb or any other, so there is nothing to offer.
  it('hides inline create when the climbs layout is unknown', () => {
    const tensionClimb = { ...climb, boardType: 'tension' } as Climb;
    playlistContext.playlists = [];
    const { queryByLabelText } = renderPicker(undefined, undefined, tensionClimb);
    expect(queryByLabelText('actions.playlist.popover.createNew')).toBeNull();
  });

  // Finding 3, same rule one level up: `Climb.boardType` is a free-form string,
  // so a value this build doesn't know narrows to null. The board is then not the
  // host's either, which puts the climb's layout id in a namespace we can't name
  // — so the host board is kept WITHOUT it, never half of each. Keeping the
  // climb's layout beside the host board is the mongrel pair all over again.
  it('drops the climbs layout when its board is not a board this build knows', () => {
    const unknownBoardClimb = { ...climb, boardType: 'not-a-real-board', layoutId: 10 } as Climb;
    playlistContext.playlists = [
      makePlaylist('p-layout-1', 'Layout one'),
      { ...basePlaylist, id: 'p-layout-10', uuid: 'p-layout-10', name: 'Layout ten', layoutId: 10 },
      {
        ...basePlaylist,
        id: 'p-tension',
        uuid: 'p-tension',
        name: 'Tension crimps',
        boardType: 'tension',
        layoutId: 10,
      },
    ];
    const { getByLabelText, queryByLabelText } = renderPicker(undefined, undefined, unknownBoardClimb);
    // Host board, layout unknown: both of the host board's playlists stay, and
    // layout 10 is NOT read as "the climb's layout" on the host board.
    expect(getByLabelText('Layout one')).not.toBeNull();
    expect(getByLabelText('Layout ten')).not.toBeNull();
    expect(queryByLabelText('Tension crimps')).toBeNull();
    // And with the layout unknown there is nothing to pin a new playlist to.
    expect(queryByLabelText('actions.playlist.popover.createNew')).toBeNull();
  });

  // The other half of that rule: when the climb names the host's own board, its
  // missing layout IS the host's, so create keeps working. Only a climb on some
  // OTHER board loses the host layout.
  it('keeps the host layout when the climb names the host board and no layout', async () => {
    const kilterClimb = { ...climb, boardType: 'kilter' } as Climb;
    playlistContext.playlists = [];
    playlistContext.createPlaylist.mockResolvedValueOnce({ ...basePlaylist, id: 'p-new', uuid: 'p-new', name: 'Proj' });
    const { getByLabelText } = renderPicker(undefined, undefined, kilterClimb);

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Proj' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => {
      expect(playlistContext.createPlaylist).toHaveBeenCalledWith(
        'Proj',
        undefined,
        undefined,
        undefined,
        { boardType: 'kilter', layoutId: 1 },
        { audience: 'public', privacyRevision: 7 },
      );
    });
  });

  it('adds the climb when tapping a non-member row (optimistic + store sync)', async () => {
    playlistContext.playlists = [makePlaylist('p-1', 'Hard Crimps')];
    qstate.data = [];
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('Hard Crimps'));

    await waitFor(() => {
      expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-1', 'climb-1', 40);
    });
    expect(playlistContext.removeFromPlaylist).not.toHaveBeenCalled();
    expect(queryClientMock.setQueryData).toHaveBeenLastCalledWith(
      ['playlistMembershipOverrides', 'kilter', 1, 'climb-1'],
      {
        revision: 1,
        activeMutationOwnersByPlaylistUuid: {},
        byPlaylistUuid: { 'p-1': { isMember: true, revision: 1, pending: false } },
      },
    );
    expect(membershipStore.setMembershipForClimb).toHaveBeenCalledWith('climb-1', ['p-1']);
  });

  it('saves the preview angle when adding a cross-board climb to an existing playlist', async () => {
    const tensionClimb = { ...climb, boardType: 'tension', layoutId: 10, angle: 35 } as Climb;
    playlistContext.playlists = [
      {
        ...basePlaylist,
        id: 'p-tension',
        uuid: 'p-tension',
        name: 'Tension projects',
        boardType: 'tension',
        layoutId: 10,
      },
    ];
    const { getByLabelText } = renderPicker(undefined, undefined, tensionClimb, 35);

    fireEvent.click(getByLabelText('Tension projects'));

    await waitFor(() => {
      expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-tension', 'climb-1', 35);
    });
    expect(playlistContext.addToPlaylist).toHaveBeenCalledTimes(1);
  });

  it('removes the climb when tapping a member row', async () => {
    playlistContext.playlists = [makePlaylist('p-1', 'Hard Crimps')];
    qstate.data = ['p-1'];
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('Hard Crimps'));

    await waitFor(() => {
      expect(playlistContext.removeFromPlaylist).toHaveBeenCalledWith('p-1', 'climb-1');
    });
    expect(playlistContext.addToPlaylist).not.toHaveBeenCalled();
    expect(queryClientMock.setQueryData).toHaveBeenLastCalledWith(
      ['playlistMembershipOverrides', 'kilter', 1, 'climb-1'],
      {
        revision: 1,
        activeMutationOwnersByPlaylistUuid: {},
        byPlaylistUuid: { 'p-1': { isMember: false, revision: 1, pending: false } },
      },
    );
  });

  it('reverts the optimistic membership and surfaces an inline error on failure', async () => {
    playlistContext.playlists = [makePlaylist('p-1', 'Hard Crimps')];
    qstate.data = [];
    playlistContext.addToPlaylist.mockReset().mockRejectedValueOnce(new Error('boom'));
    const { getByLabelText, getByText } = renderPicker();

    fireEvent.click(getByLabelText('Hard Crimps'));

    await waitFor(() => {
      expect(getByText('actions.playlist.toast.addFailed')).not.toBeNull();
    });
    // Optimistic write then revert to the previous set.
    expect(queryClientMock.setQueryData).toHaveBeenNthCalledWith(
      2,
      ['playlistMembershipOverrides', 'kilter', 1, 'climb-1'],
      expect.objectContaining({
        byPlaylistUuid: { 'p-1': { isMember: true, revision: 1, pending: true } },
        activeMutationOwnersByPlaylistUuid: expect.objectContaining({ 'p-1': expect.any(Object) }),
      }),
    );
    expect(queryClientMock.setQueryData).toHaveBeenLastCalledWith(
      ['playlistMembershipOverrides', 'kilter', 1, 'climb-1'],
      { revision: 1, activeMutationOwnersByPlaylistUuid: {}, byPlaylistUuid: {} },
    );
  });

  // #3891: the climber taps a playlist, sees the optimistic checkmark, and
  // dismisses the sheet/overlay before the request settles — which on gym wifi is
  // most of the window. The catch block still runs (the rollback below proves it),
  // but `setError` on an unmounted component is a silent no-op, so the failure used
  // to reach nobody: no banner, no toast, no Sentry. These four cases pin the
  // routing; 5 and 6 are only meaningful as a pair (each alone is satisfied by an
  // always-toast or a never-toast implementation).
  describe('failure feedback survives the host being dismissed', () => {
    function setupDeferredAdd(members: string[] = []) {
      playlistContext.playlists = [makePlaylist('p-1', 'Minimoon circuit')];
      qstate.data = members;
      const pending = deferred<void>();
      const rejection = pending.promise.then(() => {
        throw new Error('offline');
      });
      // Swallow the rejection here so an unhandled-rejection warning can't fail the
      // run; the component has its own catch on the same promise.
      rejection.catch(() => {});
      return { pending, rejection };
    }

    it('toasts the failure, naming the playlist, when the picker unmounted before the add settled', async () => {
      const { pending, rejection } = setupDeferredAdd();
      playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
      const { getByLabelText, unmount } = renderPicker();

      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());
      // Optimistic checkmark is already written — this is what the climber saw
      // before dismissing.
      expect(queryClientMock.setQueryData).toHaveBeenNthCalledWith(
        2,
        ['playlistMembershipOverrides', 'kilter', 1, 'climb-1'],
        expect.objectContaining({
          byPlaylistUuid: { 'p-1': { isMember: true, revision: 1, pending: true } },
          activeMutationOwnersByPlaylistUuid: expect.objectContaining({ 'p-1': expect.any(Object) }),
        }),
      );

      unmount();
      pending.resolve();

      await waitFor(() => {
        expect(showToast).toHaveBeenCalledWith(
          'actions.playlist.toast.addFailedNamed:playlist=Minimoon circuit',
          'error',
        );
      });
      // The optimistic membership is still rolled back, so the checkmark is gone
      // when the picker is reopened.
      expect(membershipStore.setMembershipForClimb).toHaveBeenLastCalledWith('climb-1', []);
    });

    it('toasts a pending failure when the native host stays mounted after closing', async () => {
      const { pending, rejection } = setupDeferredAdd();
      playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
      const { getByLabelText, rerender, queryByText } = renderPicker();
      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());
      rerender(
        <InlinePlaylistPicker
          climb={climb}
          angle={40}
          boardName="kilter"
          layoutId={1}
          TextInputComponent={NameInput as never}
          active={false}
        />,
      );
      pending.resolve();
      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith(
          'actions.playlist.toast.addFailedNamed:playlist=Minimoon circuit',
          'error',
        ),
      );
      expect(queryByText('actions.playlist.toast.addFailed')).toBeNull();
      expect(membershipStore.setMembershipForClimb).toHaveBeenLastCalledWith('climb-1', []);
    });

    it('keeps the failure inline and does NOT toast while the picker is still mounted', async () => {
      const { pending, rejection } = setupDeferredAdd();
      playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
      const { getByLabelText, getByText } = renderPicker();

      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());
      pending.resolve();

      await waitFor(() => expect(getByText('actions.playlist.toast.addFailed')).not.toBeNull());
      // A root toast would render behind the sheet / FullWindowOverlay hosting the
      // picker, so this one must stay inline.
      expect(showToast).not.toHaveBeenCalled();
    });

    it('toasts the remove failure (not the add copy) when the picker is gone', async () => {
      const { pending, rejection } = setupDeferredAdd(['p-1']);
      playlistContext.removeFromPlaylist.mockReset().mockReturnValueOnce(rejection);
      const { getByLabelText, unmount } = renderPicker();

      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.removeFromPlaylist).toHaveBeenCalled());
      unmount();
      pending.resolve();

      await waitFor(() => {
        expect(showToast).toHaveBeenCalledWith(
          'actions.playlist.toast.removeFailedNamed:playlist=Minimoon circuit',
          'error',
        );
      });
      // Membership is restored, so the checkmark comes back.
      expect(membershipStore.setMembershipForClimb).toHaveBeenLastCalledWith('climb-1', ['p-1']);
    });

    // Mount state alone is the WRONG signal for "is a toast visible". The reaction
    // overlay's back button pops to its action menu, which unmounts the picker
    // while the FullWindowOverlay / transparent Modal is still presented — and a
    // root toast renders behind those, then self-dismisses in 3s. So the host gets
    // to say where a detached failure goes; only hosts whose dismissal IS the
    // picker's unmount (the ModalSheet) fall through to the toast.
    it('hands the failure to the host channel instead of a toast when the host outlives the picker', async () => {
      const { pending, rejection } = setupDeferredAdd();
      playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
      const onDetachedFailure = vi.fn();
      const { getByLabelText, unmount } = renderPicker(undefined, onDetachedFailure);

      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());
      // Back-to-menu: the picker goes, the overlay stays.
      unmount();
      pending.resolve();

      await waitFor(() => {
        expect(onDetachedFailure).toHaveBeenCalledWith(
          'actions.playlist.toast.addFailedNamed:playlist=Minimoon circuit',
        );
      });
      expect(showToast).not.toHaveBeenCalled();
    });

    it.each([
      ['mounted', false],
      ['unmounted', true],
    ])('reports the toggle failure to Sentry while %s', async (_label, dismiss) => {
      const { pending, rejection } = setupDeferredAdd();
      playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
      const { getByLabelText, unmount } = renderPicker();

      fireEvent.click(getByLabelText('Minimoon circuit'));
      await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());
      if (dismiss) unmount();
      pending.resolve();

      await waitFor(() => {
        expect(reportHandledError).toHaveBeenCalledWith(expect.any(Error), {
          tags: { source: 'playlist', op: 'toggle-membership' },
        });
      });
      expect(reportHandledError).toHaveBeenCalledTimes(1);
    });
  });

  it('submits through the native filled Button, which shows its own spinner while creating', async () => {
    const pending = deferred<Playlist>();
    playlistContext.createPlaylist.mockReturnValueOnce(pending.promise);
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    const submit = getByLabelText('actions.playlist.create.submit');
    // A filled native button, not a hand-rolled white-on-brand pill (2.7:1 in dark).
    expect(submit.getAttribute('data-variant')).toBe('filled');
    expect(submit.getAttribute('data-loading')).toBe('false');

    fireEvent.click(submit);
    await waitFor(() => {
      expect(getByLabelText('actions.playlist.create.submit').getAttribute('data-loading')).toBe('true');
    });
    expect(getByLabelText('actions.cancel').hasAttribute('disabled')).toBe(true);
    pending.resolve(makePlaylist('p-new', 'Projects'));
  });

  it('creates a playlist inline and adds the climb to it', async () => {
    const created = makePlaylist('p-new', 'Projects');
    playlistContext.createPlaylist.mockResolvedValueOnce(created);
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => {
      expect(playlistContext.createPlaylist).toHaveBeenCalledWith(
        'Projects',
        undefined,
        undefined,
        undefined,
        { boardType: 'kilter', layoutId: 1 },
        { audience: 'public', privacyRevision: 7 },
      );
    });
    await waitFor(() => {
      expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-new', 'climb-1', 40);
    });
  });

  it('shows who can find the new playlist under its name, for this board', () => {
    const { getByLabelText, getByTestId } = renderPicker();
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    expect(getByTestId('audience-caption').textContent).toBe('kilter-1');
  });

  it('creates private only when the climber chose it (no audience sent)', async () => {
    createAudience.publication = undefined;
    playlistContext.createPlaylist.mockResolvedValueOnce(makePlaylist('p-new', 'Projects'));
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => expect(playlistContext.createPlaylist).toHaveBeenCalled());
    expect(playlistContext.createPlaylist.mock.calls[0][5]).toBeUndefined();
  });

  it('keeps the created playlist and reports an add error (not a create error) when the follow-up add fails', async () => {
    const created = makePlaylist('p-new', 'Projects');
    playlistContext.createPlaylist.mockResolvedValueOnce(created);
    playlistContext.addToPlaylist.mockReset().mockRejectedValueOnce(new Error('add failed'));
    const { getByLabelText, queryByLabelText, getByText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => {
      expect(getByText('actions.playlist.toast.addFailedNamed:playlist=Projects')).not.toBeNull();
    });
    // Created exactly once (no duplicate), the add was attempted, and the form
    // closed — so a retry taps the existing row rather than re-creating.
    expect(playlistContext.createPlaylist).toHaveBeenCalledTimes(1);
    expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-new', 'climb-1', 40);
    expect(queryByLabelText('actions.playlist.create.submit')).toBeNull();
  });

  it('toasts a failed create-then-add when the picker went away mid-request', async () => {
    // The same hole as the toggle path, one flow over: the create succeeds, the
    // picker unmounts, then the add rejects. This one used to be gated on
    // isCurrent() — false after unmount — so it reported nothing at all. The form
    // is already closed by the time the add runs, so a stale token here means the
    // picker is gone, which is exactly when the toast is the only channel left.
    const created = makePlaylist('p-new', 'Projects');
    playlistContext.createPlaylist.mockResolvedValueOnce(created);
    const pending = deferred<void>();
    const rejection = pending.promise.then(() => {
      throw new Error('offline');
    });
    rejection.catch(() => {});
    playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
    const { getByLabelText, unmount } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalled());

    unmount();
    pending.resolve();

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('actions.playlist.toast.addFailedNamed:playlist=Projects', 'error');
    });
    expect(reportHandledError).toHaveBeenCalledWith(expect.any(Error), {
      tags: { source: 'playlist', op: 'create-then-add' },
    });
  });

  it('names the playlist when a create-then-add fails while a SECOND create form is open', async () => {
    // The other way the create token goes stale, with the picker still mounted:
    // submit a second inline create while the first playlist's add is in flight.
    // The stale continuation must still speak (dropping it loses the first
    // playlist's add silently), it must name which playlist it is about, and the
    // message has to land in the form's error slot — the list header that
    // normally carries it isn't mounted while the form is open.
    const first = makePlaylist('p-first', 'Minimoon circuit');
    const secondCreate = deferred<Playlist>();
    playlistContext.createPlaylist.mockReset().mockResolvedValueOnce(first).mockReturnValueOnce(secondCreate.promise);
    const pendingAdd = deferred<void>();
    const rejection = pendingAdd.promise.then(() => {
      throw new Error('offline');
    });
    rejection.catch(() => {});
    playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(rejection);
    const { getByLabelText, getByText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Minimoon circuit' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalledWith('p-first', 'climb-1', 40));

    // Second create: bumps the token, so the first add's continuation is stale.
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Board projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    await waitFor(() => expect(playlistContext.createPlaylist).toHaveBeenCalledTimes(2));

    pendingAdd.resolve();

    await waitFor(() => {
      expect(getByText('actions.playlist.toast.addFailedNamed:playlist=Minimoon circuit')).not.toBeNull();
    });
    // Still mounted, so nothing goes to the (invisible-behind-the-host) toast.
    expect(showToast).not.toHaveBeenCalled();
    secondCreate.resolve(makePlaylist('p-second', 'Board projects'));
  });

  it('shows a create failure inline and keeps the form open without adding', async () => {
    playlistContext.createPlaylist.mockRejectedValueOnce(new Error('create failed'));
    const { getByLabelText, getByText } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));

    await waitFor(() => {
      expect(getByText('actions.playlist.toast.createFailed')).not.toBeNull();
    });
    expect(playlistContext.addToPlaylist).not.toHaveBeenCalled();
    // Form stays open (submit still present) so the user can fix and retry.
    expect(getByLabelText('actions.playlist.create.submit')).not.toBeNull();
  });

  it('blocks create with an empty name and shows a validation error', () => {
    const { getByLabelText, getByText } = renderPicker();
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    expect(getByText('actions.playlist.validation.nameRequired')).not.toBeNull();
    expect(playlistContext.createPlaylist).not.toHaveBeenCalled();
  });

  it('ignores repeat taps on a playlist row while its toggle is in flight', async () => {
    playlistContext.playlists = [makePlaylist('p-1', 'Hard Crimps')];
    qstate.data = [];
    const addDeferred = deferred<void>();
    playlistContext.addToPlaylist.mockReset().mockReturnValueOnce(addDeferred.promise);
    const { getByLabelText } = renderPicker();

    fireEvent.click(getByLabelText('Hard Crimps')); // add — in flight
    fireEvent.click(getByLabelText('Hard Crimps')); // ignored while the first settles

    await waitFor(() => expect(playlistContext.addToPlaylist).toHaveBeenCalledTimes(1));
    expect(playlistContext.removeFromPlaylist).not.toHaveBeenCalled();
    addDeferred.resolve();
  });

  it('stops a create continuation after closing a retained native host and unlocks the draft', async () => {
    const pending = deferred<Playlist>();
    playlistContext.createPlaylist.mockReturnValueOnce(pending.promise);
    const { getByLabelText, rerender } = renderPicker();
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    await waitFor(() => expect(playlistContext.createPlaylist).toHaveBeenCalled());
    const pickerProps = {
      climb,
      angle: 40,
      boardName: 'kilter' as const,
      layoutId: 1,
      TextInputComponent: NameInput as never,
    };
    rerender(<InlinePlaylistPicker {...pickerProps} active={false} />);
    await act(async () => pending.resolve(makePlaylist('p-new', 'Projects')));
    expect(playlistContext.addToPlaylist).not.toHaveBeenCalled();
    rerender(<InlinePlaylistPicker {...pickerProps} />);
    expect(getByLabelText('actions.playlist.create.submit').getAttribute('data-loading')).toBe('false');
    expect((getByLabelText('name-input') as HTMLInputElement).value).toBe('Projects');
  });

  it('aborts the create continuation when the picker unmounts mid-create', async () => {
    const createDeferred = deferred<Playlist>();
    playlistContext.createPlaylist.mockReturnValueOnce(createDeferred.promise);
    const { getByLabelText, unmount } = renderPicker();

    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    fireEvent.change(getByLabelText('name-input'), { target: { value: 'Projects' } });
    fireEvent.click(getByLabelText('actions.playlist.create.submit'));
    await waitFor(() => expect(playlistContext.createPlaylist).toHaveBeenCalled());

    // Dismiss the overlay (back / backdrop) → picker unmounts → in-flight create's
    // continuation must abort rather than add the climb the user backed out of.
    unmount();
    createDeferred.resolve(makePlaylist('p-new', 'Projects'));
    await createDeferred.promise;
    await Promise.resolve();

    expect(playlistContext.addToPlaylist).not.toHaveBeenCalled();
  });
});

describe('InlinePlaylistPicker bounded layout', () => {
  beforeEach(() => {
    playlistContext.isAuthenticated = true;
    playlistContext.isLoading = false;
    playlistContext.playlists = [];
    layoutCapture.onHeaderLayout = undefined;
  });
  const pickerProps = {
    climb,
    angle: 40,
    boardName: 'kilter' as const,
    layoutId: 1,
    TextInputComponent: NameInput,
  };

  it('fills the native sheet body and gives list and create form a shrinkable viewport', () => {
    playlistContext.isAuthenticated = true;
    const { container, getByLabelText } = render(<InlinePlaylistPicker {...pickerProps} layout="fill" />);
    expect(JSON.parse(container.firstElementChild?.getAttribute('data-style') ?? '{}')).toMatchObject({
      flex: 1,
      minHeight: 0,
    });
    expect(JSON.parse(container.querySelector('[data-flat-list]')?.getAttribute('data-style') ?? '{}')).toMatchObject({
      flex: 1,
      minHeight: 0,
    });
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    expect(JSON.parse(container.querySelector('[data-scroll-view]')?.getAttribute('data-style') ?? '{}')).toMatchObject(
      { flex: 1, minHeight: 0 },
    );
  });

  it('remeasures the content-host viewport below large headers without a minimum floor', () => {
    playlistContext.isAuthenticated = true;
    const { container, getByLabelText, rerender } = render(<InlinePlaylistPicker {...pickerProps} maxHeight={200} />);
    const listStyle = () => JSON.parse(container.querySelector('[data-flat-list]')?.getAttribute('data-style') ?? '{}');
    act(() => layoutCapture.onHeaderLayout?.({ nativeEvent: { layout: { height: 150 } } }));
    expect(listStyle()).toEqual({ maxHeight: 50 });
    act(() => layoutCapture.onHeaderLayout?.({ nativeEvent: { layout: { height: 230 } } }));
    expect(listStyle()).toEqual({ maxHeight: 0 });
    rerender(<InlinePlaylistPicker {...pickerProps} maxHeight={320} />);
    expect(listStyle()).toEqual({ maxHeight: 90 });
    fireEvent.click(getByLabelText('actions.playlist.popover.createNew'));
    expect(JSON.parse(container.querySelector('[data-scroll-view]')?.getAttribute('data-style') ?? '{}')).toEqual({
      maxHeight: 90,
    });
  });

  it('keeps enlarged signed-out copy scrollable within native fill and measured overlay bounds', () => {
    playlistContext.isAuthenticated = false;
    const { container, getByText, rerender } = render(<InlinePlaylistPicker {...pickerProps} layout="fill" />);
    const scrollStyle = () =>
      JSON.parse(container.querySelector('[data-scroll-view]')?.getAttribute('data-style') ?? '{}');
    expect(scrollStyle()).toMatchObject({ flex: 1, minHeight: 0 });
    expect(getByText('actions.playlist.popover.signInBlurb').closest('[data-scroll-view]')).not.toBeNull();
    rerender(<InlinePlaylistPicker {...pickerProps} maxHeight={200} />);
    act(() => layoutCapture.onHeaderLayout?.({ nativeEvent: { layout: { height: 150 } } }));
    expect(scrollStyle()).toEqual({ maxHeight: 50 });
    act(() => layoutCapture.onHeaderLayout?.({ nativeEvent: { layout: { height: 230 } } }));
    expect(scrollStyle()).toEqual({ maxHeight: 0 });
  });

  it('keeps unconstrained content hosts content-sized', () => {
    const { container } = render(<InlinePlaylistPicker {...pickerProps} />);
    expect(JSON.parse(container.firstElementChild?.getAttribute('data-style') ?? '{}')).not.toHaveProperty('flex');
    expect(JSON.parse(container.querySelector('[data-flat-list]')?.getAttribute('data-style') ?? '{}')).toEqual({});
  });
});
