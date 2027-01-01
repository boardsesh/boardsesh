// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbVideoBoard, ClimbVideoBoardChoices } from '../../../lib/video-post/climb-video-requests';

const { phone } = vi.hoisted(() => ({
  phone: {
    sessionPath: '',
    /** By slug. */
    boards: {} as Record<string, unknown>,
    active: null as unknown,
    asked: [] as unknown[],
    answer: async (): Promise<unknown> => ({ boards: [], loggedOnUuid: null }),
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('@shopify/flash-list', async () => ({
  FlashList: (await import('../../video-player/__tests__/fake-list')).List,
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../lib/graphql/hooks', () => ({
  useBoardBySlug: (slug: string | null) => ({ data: slug === null ? undefined : phone.boards[slug] }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: phone.active }) }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoBoards: (...asked: unknown[]) => {
    phone.asked.push(asked);
    return phone.answer();
  },
}));
vi.mock('../../../providers/queue/queue-contexts', () => ({ useSessionBoardPath: () => phone.sessionPath }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h4>{title}</h4> }));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { SendDetails, type PlaceOnDetails } from '../SendDetails';
import { useBoardToPost } from '../use-board-to-post';
import type { VideoPostTarget } from '../video-post-target';

const mine = (uuid: string, changes: Partial<UserBoard> = {}) =>
  ({
    uuid,
    name: `Board ${uuid}`,
    boardType: 'kilter',
    layoutId: 1,
    hideLocation: false,
    isPublic: true,
    ...changes,
  }) as UserBoard;
const listed = (uuid: string, changes: Partial<ClimbVideoBoard> = {}): ClimbVideoBoard => ({
  uuid,
  name: `Board ${uuid}`,
  gymUuid: `gym ${uuid}`,
  gymName: 'Blochaus',
  seenBy: 'EVERYONE',
  ...changes,
});
const answers = (boards: ClimbVideoBoard[], loggedOnUuid: string | null = null) => {
  phone.answer = async (): Promise<ClimbVideoBoardChoices> => ({ boards, loggedOnUuid });
};
const NEVER = () => new Promise<never>(() => {});

function Page({ target, tickUuid }: { target: VideoPostTarget; tickUuid: string | null }) {
  const { board, wallSize, boardName, layoutId, choices } = useBoardToPost(target, tickUuid);
  const place: PlaceOnDetails = {
    log: { on: { kind: 'unseen' } } as PlaceOnDetails['log'],
    newLog: null,
    problem: null,
    isReady: true,
    watchers: 'Everyone can watch',
    picker: null,
    board,
    wallSize,
    boardName,
    layoutId,
    boards: choices,
  };
  return (
    <>
      <SendDetails
        sends={[{ id: 'one', target, still: null, place, problem: null, onPress: null }]}
        leading={{ kind: 'back', onPress: () => {} }}
        number={1}
        isLinked={false}
        isBusy={false}
        onPost={() => {}}
      />
      <output>{board?.uuid ?? 'no board'}</output>
    </>
  );
}
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    // React Query hands over its answers in a timer.
    await new Promise((resolve) => setTimeout(resolve));
  });
async function open(changes: Partial<VideoPostTarget> = {}, tickUuid: string | null = null) {
  const target: VideoPostTarget = {
    climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false },
    layoutId: 1,
    difficulty: null,
    isHidden: false,
    sticker: null,
    caption: '',
    ...changes,
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page target={target} tickUuid={tickUuid} />
    </QueryClientProvider>,
  );
  await settled();
}
const sent = () => screen.getByRole('status').textContent;
const publicBoard = 'Your video can show the board and gym names. You can change or hide them here.';
/** What the row says about the board. */
const row = () => screen.queryByTestId('details-board')?.getAttribute('aria-label')?.replace('Board, ', '') ?? null;
const change = async () => {
  fireEvent.click(screen.getByTestId('details-board'));
  await settled();
};
/** What the sheet says about who sees the board that is chosen. */
const whoSees = async () => {
  await change();
  return screen.getByRole('radio', { checked: true }).title;
};
const tap = async (name: string | RegExp, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};

beforeEach(() => {
  Object.assign(phone, {
    sessionPath: '/b/crew/40',
    boards: { crew: mine('session') },
    active: mine('active'),
    asked: [],
  });
  answers([listed('active'), listed('session'), listed('log')], 'log');
});
afterEach(cleanup);

describe('the board that a new video names', () => {
  it('is the one of the log it started from', async () => {
    await open({ isFromLog: true });
    expect([sent(), row()]).toEqual(['log', `Board log · Blochaus, ${publicBoard}`]);
  });

  it('is asked for with the log, however old that is, and is picked for them', async () => {
    phone.answer = async () => ({
      boards: [listed('active'), listed('session'), listed('back-then')],
      loggedOnUuid: phone.asked.some((asked) => (asked as unknown[])[3] === 'tick-1') ? 'back-then' : null,
    });
    await open({ isFromLog: true }, 'tick-1');
    expect(phone.asked).toEqual([['kilter', 'climb-1', ['session', 'active'], 'tick-1']]);
    expect([sent(), row()]).toEqual(['back-then', `Board back-then · Blochaus, ${publicBoard}`]);
  });

  it('is asked for without the log when it did not start at one', async () => {
    await open({}, 'tick-1');
    expect(phone.asked).toEqual([['kilter', 'climb-1', ['session', 'active'], null]]);
  });

  it('is the one of the live session anywhere else, and then the active one', async () => {
    await open();
    expect(sent()).toBe('session');
    cleanup();
    phone.sessionPath = '';
    await open();
    expect(sent()).toBe('active');
  });

  it('is not another one for a log without a board, or on one that they can’t open', async () => {
    answers([listed('active'), listed('session')]);
    await open({ isFromLog: true });
    expect([sent(), row()]).toEqual(['no board', 'Choose board']);
  });

  it.each([
    ['has not answered', NEVER],
    ['can’t be reached', () => Promise.reject(new Error('offline'))],
  ])('is not another one for a log while the server %s', async (_what, answer) => {
    phone.answer = answer;
    await open({ isFromLog: true });
    expect([sent(), row()]).toEqual(['no board', 'Choose board']);
    await change();
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  });

  it('follows the log as soon as the server has answered', async () => {
    let answer = (_choices: ClimbVideoBoardChoices) => {};
    phone.answer = () => new Promise<ClimbVideoBoardChoices>((resolve) => (answer = resolve));
    await open({ isFromLog: true });
    expect(sent()).toBe('no board');
    await act(async () => answer({ boards: [listed('active'), listed('log')], loggedOnUuid: 'log' }));
    await settled();
    expect(sent()).toBe('log');
  });

  it.each([
    ['another type', { boardType: 'tension' }],
    ['another layout', { layoutId: 8 }],
  ])('is never one of %s', async (_what, other) => {
    phone.boards = { crew: mine('session', other) };
    phone.active = mine('active', other);
    phone.answer = NEVER;
    await open();
    expect([sent(), row(), phone.asked]).toEqual(['no board', null, [['kilter', 'climb-1', [], null]]]);
  });

  it('is none when the climb came without a layout to compare', async () => {
    phone.answer = NEVER;
    await open({ layoutId: undefined });
    expect(sent()).toBe('no board');
  });

  it('is not one that the server does not take', async () => {
    answers([listed('other')]);
    await open();
    expect([sent(), row()]).toEqual(['no board', 'Choose board']);
  });

  it('is not asked about when there is none to pick', async () => {
    answers([]);
    await open();
    expect([sent(), row()]).toEqual(['no board', null]);
  });

  it('goes by the phone alone without a signal, and promises nothing', async () => {
    phone.answer = async () => {
      throw new Error('offline');
    };
    phone.sessionPath = '';
    phone.active = mine('active', { gymUuid: 'gym', gymName: 'Blochaus' });
    await open();
    expect([sent(), row(), await whoSees()]).toEqual([
      'active',
      `Board active · Blochaus, ${publicBoard}`,
      'Maybe everyone',
    ]);
    cleanup();
    phone.active = mine('active', { gymUuid: 'gym', gymName: 'Blochaus', hideLocation: true });
    await open();
    expect([row(), await whoSees()]).toEqual(['Board active', 'Only you']);
    cleanup();
    // Even with a public gym, most climbers won't see the name of these two.
    for (const audience of [{ isPublic: false }, { isUnlisted: true }]) {
      phone.active = mine('active', { gymUuid: 'gym', gymName: 'Blochaus', ...audience });
      await open();
      expect([row(), await whoSees()]).toEqual(['Board active · Blochaus', 'Climbers with access']);
      cleanup();
    }
    // At home: no gym.
    phone.active = mine('active');
    await open();
    expect([row(), await whoSees()]).toEqual(['Board active', 'Only you']);

    expect(document.body.textContent).toContain('Your other boards didn’t load.');
    answers([listed('active'), listed('other')]);
    await tap('Try again');
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});

describe('picking another', () => {
  it('takes a tap for the answer, and says before that who sees which', async () => {
    const home = listed('home', { gymUuid: null, gymName: null, seenBy: 'NOBODY' });
    answers([listed('session'), listed('crew', { seenBy: 'WITH_ACCESS' }), home]);
    await open();
    await change();
    expect(screen.getAllByRole('radio').map((each) => [each.textContent, each.title])).toEqual([
      ['Board session · Blochaus', 'Everyone sees it'],
      ['Board crew · Blochaus', 'Climbers with access'],
      ['Board home', 'Only you'],
      ['Don’t show a board', ''],
    ]);
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Board session · Blochaus');
    await tap('Board crew · Blochaus', 'radio');
    expect(row()).toBe('Board crew · Blochaus');
    await tap('Board home', 'radio');
    expect([sent(), row(), screen.queryByRole('dialog')]).toEqual(['home', 'Board home', expect.anything()]);
  });

  it('leaves the board out, and does not guess again', async () => {
    await open({ isFromLog: true });
    await change();
    await tap('Don’t show a board', 'radio');
    // An answer of its own, and none that is still open.
    expect([sent(), row()]).toEqual(['no board', 'Kilter Board']);
    expect(document.body.textContent).not.toContain(publicBoard);
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Don’t show a board');
  });

  it('keeps what they picked while the server was still looking', async () => {
    let answer = (_choices: ClimbVideoBoardChoices) => {};
    phone.answer = () => new Promise<ClimbVideoBoardChoices>((resolve) => (answer = resolve));
    await open({ isFromLog: true });
    await change();
    expect(screen.getByLabelText('Getting your boards')).toBeTruthy();
    await tap('Board active', 'radio');
    await act(async () => answer({ boards: [listed('log'), listed('active')], loggedOnUuid: 'log' }));
    expect(sent()).toBe('active');
  });
});
