// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLinksGqlRow, Climb } from '@boardsesh/shared-schema';

// From the ⋯ on a card to the server and back, with the real list, the real host and the real sheet.
const app = vi.hoisted(() => ({
  account: 1,
  isSignedIn: true,
  isOffline: false,
  compare: null as ((reel: unknown) => void) | null,
  rows: [] as unknown[],
  /** The report is on its way until this lets it end. */
  answer: async (): Promise<unknown> => true,
  sent: [] as Record<string, unknown>[],
  asked: [] as string[],
  sentry: [] as unknown[],
  sendsAgain: false,
  loads: 0,
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: unknown, about: unknown) => app.sentry.push(about),
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, { input }: { input?: Record<string, unknown> }) => {
      if (!input) {
        app.loads += 1;
        return { betaLinks: app.rows };
      }
      app.sent.push(input);
      return { reportBetaLink: await app.answer() };
    },
  }),
}));
vi.mock('../../../lib/graphql/hooks', async () => await import('../../../lib/graphql/hooks/use-beta-links'));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => [] }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: app.isSignedIn }) }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return app.sendsAgain;
    },
  useChoose: () => async () => null,
}));
vi.mock('../../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: { children: unknown }) => children,
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({
  useHostedOnClimb: () => ({ rows: [], canWatch: false, isWaiting: false, isKnown: true, isError: false }),
}));
vi.mock('../../play-drawer/BetaVideoCard', () => ({
  BetaVideoCard: ({ link }: { link: { link: string } }) => <p>{link.link}</p>,
}));
vi.mock('../../video-compare/CompareReelHost', () => ({ useCompareReel: () => app.compare }));
type MenuProps = {
  accessibilityLabel: string;
  actions: { label: string; dividerBefore?: boolean }[];
  onSelectIndex: (index: number) => void;
};
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ accessibilityLabel, actions, onSelectIndex }: MenuProps) => (
    <div role="group" aria-label={accessibilityLabel}>
      {actions.map(({ label, dividerBefore }, index) => (
        <button key={label} data-line={dividerBefore} onClick={() => onSelectIndex(index)}>
          {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { goneVideos, isLinkHidden } from '../../../lib/climb-videos/gone-videos';
import { useBetaVideos } from '../../climb-videos/use-beta-videos';
import {
  publishRoutePlayerBusy,
  resetRoutePlayerHandoffForTests,
  useRoutePlayerBusy,
} from '../../play-drawer/route-player-handoff';
import { ReelCard } from '../../video-compare/ReelCard';
import { useIsReportingLink } from '../link-report-context';
import { LinkReportHost } from '../LinkReportHost';

const REEL = 'https://www.instagram.com/reel/aaa/';
const TIKTOK = 'https://www.tiktok.com/@kai/video/12345';
const row = (changes: Partial<BetaLinksGqlRow> = {}): BetaLinksGqlRow => ({
  climbUuid: 'abc',
  link: REEL,
  foreignUsername: 'kai',
  angle: 40,
  thumbnail: null,
  isListed: true,
  createdAt: '2026-06-12T00:00:00.000Z',
  tickUuid: null,
  boardId: null,
  ...changes,
});
const climb = { uuid: 'abc', name: 'Left Hand First', difficulty: '6c/V5' } as Climb;

function Shelf() {
  const { items } = useBetaVideos('kilter', climb.uuid);
  return items.map((item) =>
    item.kind === 'link' ? (
      <ReelCard key={item.key} link={item.link} climb={climb} boardName="kilter" angle={40} />
    ) : null,
  );
}
function RouteState() {
  return <p>{useRoutePlayerBusy(true) ? 'the player has to stay' : 'the player can close'}</p>;
}
const Playing = () => (useIsReportingLink() ? 'the video stops' : 'the video plays');

/** Long enough for the list and the sheet to load, and for an answer to come in. */
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
async function show({ isPane = false }: { isPane?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (hasShelf: boolean) => (
    <QueryClientProvider client={client}>
      <RouteState />
      <LinkReportHost isPane={isPane}>{[<Playing key="p" />, hasShelf && <Shelf key="s" />]}</LinkReportHost>
    </QueryClientProvider>
  );
  const view = render(page(true));
  await settled();
  const again = async (hasShelf = true) => {
    view.rerender(page(hasShelf));
    await settled();
  };
  return { again, close: view.unmount };
}
const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
const cancel = async () => {
  fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
  await settled();
};
const text = () => document.body.textContent ?? '';
const isOpen = () => screen.queryByRole('dialog') !== null;
const isOnShelf = (link: string) => screen.queryByText(link) !== null;
/** The reel, for any other list that has it. */
const isShownOn = (climb_uuid: string) => !isLinkHidden(goneVideos.get(), { climb_uuid, link: `${REEL}?igsh=x` });
const menus = () =>
  screen.queryAllByRole('group').map((menu) => [
    menu.getAttribute('aria-label'),
    ...within(menu)
      .getAllByRole('button')
      .map(({ textContent }) => textContent),
  ]);
const openFor = async (menu: string) => {
  fireEvent.click(within(screen.getByRole('group', { name: menu })).getByRole('button', { name: 'Report this link' }));
  await settled();
};
const KAIS = 'More about @kai’s reel';
const refused = (code: string) => ({
  response: { errors: [{ message: 'The server’s own words.', extensions: { code } }] },
});
const isRefusedWith = (code: string) => async () => {
  throw refused(code);
};
function held() {
  let end = (_answer: Promise<unknown>) => {};
  app.answer = () => new Promise((resolve) => (end = resolve));
  return (answer: Promise<unknown>) => end(answer);
}

beforeEach(() => {
  Object.assign(app, {
    account: 1,
    isSignedIn: true,
    isOffline: false,
    compare: null,
    rows: [row()],
    answer: async () => true,
    sent: [],
    asked: [],
    sentry: [],
    sendsAgain: false,
    loads: 0,
  });
  goneVideos.clear();
  resetRoutePlayerHandoffForTests();
});
afterEach(cleanup);

describe('the ⋯ on a card', () => {
  it('has Report under Compare on a reel, with a line between them, and each does its own', async () => {
    const compared = vi.fn();
    app.compare = compared;
    app.rows = [row(), row({ link: TIKTOK })];
    await show();
    expect(menus()).toEqual([
      [KAIS, 'Compare with this reel', 'Report this link'],
      ['More about this video', 'Report this link'],
    ]);
    const lines = screen.getAllByRole('button').map((each) => each.dataset.line ?? 'no line');
    expect(lines).toEqual(['no line', 'true', 'true']);
    await tap('Compare with this reel');
    expect(compared.mock.calls).toEqual([
      [
        {
          climb: { boardName: 'kilter', uuid: 'abc', name: 'Left Hand First', difficulty: '6c/V5', angle: 40 },
          link: REEL,
          name: '@kai',
        },
      ],
    ]);
    expect(isOpen()).toBe(false);
    await openFor(KAIS);
    expect([isOpen(), compared.mock.calls.length]).toEqual([true, 1]);
  });

  it('has only Report where there is no Compare', async () => {
    app.rows = [row({ foreignUsername: null }), row({ link: TIKTOK })];
    await show();
    expect(menus()).toEqual([
      ['More about this reel', 'Report this link'],
      ['More about this video', 'Report this link'],
    ]);
    await openFor('More about this reel');
    expect(isOpen()).toBe(true);
  });

  it('is not there for somebody who is signed out, except to compare', async () => {
    app.isSignedIn = false;
    app.rows = [row(), row({ link: TIKTOK })];
    const { again } = await show();
    expect([menus(), isOnShelf(REEL), isOnShelf(TIKTOK)]).toEqual([[], true, true]);
    app.compare = () => {};
    // A shelf that starts over: the cards only read Compare when they are drawn.
    await again(false);
    await again();
    expect(menus()).toEqual([[KAIS, 'Compare with this reel']]);
  });

  it('has no Report on a link the server takes no report on', async () => {
    app.rows = [
      row({ link: 'https://www.youtube.com/watch?v=abcdefg' }),
      row({ link: 'https://www.instagram.com/kai/' }),
      row({ link: 'https://vm.tiktok.com/ZMabcdef/' }),
    ];
    await show();
    expect(menus()).toEqual([['More about this video', 'Report this link']]);
  });
});

describe('reporting a link', () => {
  it('says what it is about and who sees it, and offers no block', async () => {
    app.rows = [row({ link: TIKTOK })];
    await show();
    await openFor('More about this video');
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Report link');
    expect(screen.getByTestId('report-link-subject').textContent).toBe('@kai’s video on Left Hand First');
    expect(screen.getAllByRole('radio').map(({ textContent }) => textContent)).toEqual([
      'I’m in it and didn’t agree',
      'Nudity, hate or abuse',
      'Shows a child or private details',
      'Spam or ads',
      'Wrong climb, or not climbing',
      'Something else',
    ]);
    expect(text()).toContain('nobody else learns it was you. On TikTok it stays up either way.');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('says only the climb where nobody knows whose it is', async () => {
    app.rows = [row({ foreignUsername: ' ' })];
    await show();
    await openFor('More about this reel');
    expect(screen.getByTestId('report-link-subject').textContent).toBe('Left Hand First');
  });

  it('sends the climb the link is on, which can be another one than on screen', async () => {
    app.rows = [row({ climbUuid: 'its-twin' })];
    await show();
    await openFor(KAIS);
    await tap('Something else', 'radio');
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'It plays somebody’s phone number.' } });
    await tap('Send');
    expect(app.sent).toEqual([
      {
        boardType: 'kilter',
        climbUuid: 'its-twin',
        link: REEL,
        reason: 'OTHER',
        note: 'It plays somebody’s phone number.',
      },
    ]);
  });

  it('takes the card away at once, and asks for the list again when it arrived', async () => {
    app.rows = [row(), row({ link: TIKTOK })];
    const arrive = held();
    await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    expect(isOnShelf(REEL)).toBe(true);
    await tap('Send');
    expect([isOnShelf(REEL), isOnShelf(TIKTOK), app.loads]).toEqual([false, true, 1]);
    app.rows = [row({ link: TIKTOK })];
    arrive(Promise.resolve(true));
    await settled();
    expect([isOnShelf(REEL), app.loads]).toEqual([false, 2]);
    expect(text()).toContain('Thanks. You won’t see this link again.');
    await tap('Done');
    expect(isOpen()).toBe(false);
  });

  it.each([
    ['that did not go through', 'INTERNAL_SERVER_ERROR', 'Your report didn’t go through. Try again.', 1],
    ['too many', 'RATE_LIMITED', 'That’s a lot of reports at once. Try again later.', 0],
  ])('puts the card back after one %s, and can be sent again', async (_what, code, words, faults) => {
    app.answer = isRefusedWith(code);
    await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    await tap('Send');
    expect([isOnShelf(REEL), app.loads]).toEqual([true, 1]);
    expect(text()).toContain(words);
    expect(app.sentry).toEqual(Array(faults).fill({ tags: { source: 'beta-link-report', op: 'report' } }));
    app.answer = async () => true;
    await tap('Send');
    expect([isOnShelf(REEL), app.sent.length]).toEqual([false, 2]);
  });

  it.each([
    ['on every climb', 'Nudity, hate or abuse', false, 'Thanks. You won’t see this link again.'],
    [
      'only on that climb',
      'Wrong climb, or not climbing',
      true,
      'Thanks. You won’t see this link on this climb again.',
    ],
  ])('hides the video %s after "%s", as the server does', async (_where, reason, isElsewhere, words) => {
    const answer = held();
    await show();
    await openFor(KAIS);
    await tap(reason, 'radio');
    await tap('Send');
    expect([isOnShelf(REEL), isShownOn('its-twin')]).toEqual([false, isElsewhere]);
    answer(Promise.reject(refused('INTERNAL_SERVER_ERROR')));
    await settled();
    expect([isOnShelf(REEL), isShownOn('its-twin')]).toEqual([true, true]);
    app.answer = async () => true;
    await tap('Send');
    expect([isOnShelf(REEL), isShownOn('its-twin')]).toEqual([false, isElsewhere]);
    expect(text()).toContain(words);
  });

  it('waits for a signal', async () => {
    app.isOffline = true;
    await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    expect(text()).toContain('Connect to the internet to send your report.');
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
  });

  it('leaves a link that was gone already off the shelf', async () => {
    app.answer = isRefusedWith('BETA_LINK_UNAVAILABLE');
    await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    await tap('Send');
    expect(text()).toContain('This link is already gone.');
    expect([isOnShelf(REEL), app.loads]).toEqual([false, 2]);
  });
});

describe('the sheet', () => {
  it('stays while the shelf goes away for another climb', async () => {
    const { again } = await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    await again(false);
    expect(isOnShelf(REEL)).toBe(false);
    await tap('Send');
    expect(app.sent).toHaveLength(1);
    expect(text()).toContain('Thanks.');
  });

  it('starts empty for the next link, also with the first one on its way', async () => {
    app.rows = [row(), row({ link: TIKTOK })];
    const fail = held();
    await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    await tap('Send');
    await openFor('More about this video');
    expect(screen.getAllByRole('radio').filter((each) => each.getAttribute('aria-checked') === 'true')).toEqual([]);
    expect(screen.getByRole('radio', { name: 'Spam or ads' }).hasAttribute('disabled')).toBe(false);
    // The first one's sheet is gone, so a question says that it failed.
    fail(Promise.reject(refused('INTERNAL_SERVER_ERROR')));
    await settled();
    expect(app.asked).toEqual(['Your report didn’t go through. Try again.']);
    expect([isOnShelf(REEL), text().includes('didn’t go through')]).toEqual([true, false]);
    app.answer = async () => true;
    await tap('Nudity, hate or abuse', 'radio');
    await tap('Send');
    expect(app.sent.map(({ link, reason }) => [link, reason])).toEqual([
      [REEL, 'SPAM'],
      [TIKTOK, 'ABUSE'],
    ]);
  });

  it('opens again for the same link', async () => {
    await show();
    await openFor(KAIS);
    await cancel();
    expect(isOpen()).toBe(false);
    await openFor(KAIS);
    expect(isOpen()).toBe(true);
  });

  it('can still send again after the whole player was closed', async () => {
    const fail = held();
    app.sendsAgain = true;
    const { close } = await show();
    await openFor(KAIS);
    await tap('Spam or ads', 'radio');
    await tap('Send');
    close();
    app.answer = async () => true;
    fail(Promise.reject(refused('INTERNAL_SERVER_ERROR')));
    await settled();
    expect([app.asked.length, app.sent.length]).toEqual([1, 2]);
    expect(goneVideos.get().size).toBe(1);
  });

  it('goes with the account that opened it', async () => {
    const { again } = await show();
    await openFor(KAIS);
    app.account = 2;
    await again();
    expect(isOpen()).toBe(false);
  });

  it('keeps the player open, unless that is a pane', async () => {
    await show();
    expect(text()).toContain('the player can close');
    await openFor(KAIS);
    expect(text()).toMatch(/the player has to stay.*the video stops/);
    await cancel();
    expect(text()).toMatch(/the player can close.*the video plays/);
    cleanup();
    await show({ isPane: true });
    await openFor(KAIS);
    expect([isOpen(), text().includes('the player can close')]).toEqual([true, true]);
  });

  it('leaves the player to Compare when that has something open too', async () => {
    await show();
    act(() => publishRoutePlayerBusy('compare', true));
    await openFor(KAIS);
    await cancel();
    expect(text()).toContain('the player has to stay');
  });
});
