// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// How the pages of a queue turn is in climber-reports-screen.test.tsx: both queues use the same parts.

const app = vi.hoisted(() => ({
  isAdmin: true,
  isAsking: false,
  isOffline: false,
  canOpen: true,
  opened: [] as string[],
  told: [] as string[],
  asked: [] as string[],
  reported: [] as unknown[],
}));
const server = vi.hoisted(() => ({ betaLinkReports: vi.fn(), resolveBetaLinkReports: vi.fn() }));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const openURL = async (url: string) => {
    app.opened.push(url);
    if (!app.canOpen) {
      throw new Error('No app for it');
    }
  };
  const RefreshControl = ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>pull</button>;
  return { ...reactNative, RefreshControl, Linking: { openURL } };
});
vi.mock('expo-image', () => ({ Image: ({ source }: { source: { uri: string } }) => <img alt="" src={source.uri} /> }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: ReactNode }) => <div data-testid="not in a replay">{children}</div>,
}));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose, dirty }: { onClose: () => void; dirty: boolean }) => ({
    requestClose: () => (dirty ? app.asked.push('Discard?') : onClose()),
  }),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://api.test', WEB_BASE_URL: 'https://www.test' }));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: unknown, context: unknown) => app.reported.push(context),
}));
vi.mock('../../../lib/graphql/hooks/use-is-admin', () => ({
  useIsAdmin: () => ({ isAdmin: app.isAdmin, isLoading: app.isAsking }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../lib/link-reports/beta-link-report-requests', () => server);
vi.mock('../../../providers/dialog-provider', () => ({
  useChoose:
    () =>
    async ({ title, message }: { title: string; message?: string }) =>
      void app.told.push([title, message].filter(Boolean).join(' ')),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid={`icon ${name}`} /> }));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { betaLinkReport, linkReviewItem } from '../../../dev/fixtures/link-reviews';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../../../lib/graphql/query-keys';
import {
  decideOn,
  onItsWay,
  pageOf,
  refused,
  settled,
  sheet,
  tap,
  text,
} from '../../moderation/__tests__/queue-on-screen';
import { LinkReportsScreen } from '../LinkReportsScreen';

const REEL = 'https://www.instagram.com/reel/StoryOne/';
/** The same video as on the first card, in another spelling, on another climb. */
const elsewhere = linkReviewItem({
  id: '2',
  climbUuid: 'other-climb',
  climbName: 'Floats Your Boat',
  link: 'https://www.instagram.com/p/StoryOne/?igsh=abc',
  reports: [betaLinkReport({ id: '2' })],
});
/** Another video on the same climb. */
const beside = linkReviewItem({
  id: '3',
  link: 'https://www.tiktok.com/@kai/video/7300000000000000001',
  postedBy: 'kai',
  reports: [betaLinkReport({ id: '3' })],
});
const CHANGED = 'BETA_LINK_REPORTS_CHANGED';
const LISTS = [
  ['betaLinks', 'kilter', 'story-climb'],
  [RECENT_BETA_LINKS_QUERY_KEY, 10, 'kilter', 1],
];
let client = new QueryClient();
const cards = () => screen.queryAllByRole('group', { name: 'Decide' }).length;
const picked = () => sheet().getByRole('radio', { checked: true }).textContent;
const pick = (name: string) => {
  sheet().getByRole('radio', { name }).click();
  return settled();
};
/** Whether the lists of links on climbs and on Home are asked for again. */
const listsAreOld = () => LISTS.map((queryKey) => client.getQueryState(queryKey)?.isInvalidated);

async function open() {
  const page = () => (
    <QueryClientProvider client={client}>
      <LinkReportsScreen />
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  await settled();
  /** Draws it again, with what changed on the phone. */
  return async (changes: Partial<typeof app>) => {
    Object.assign(app, changes);
    rerender(page());
    await settled();
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isAdmin: true,
    isAsking: false,
    isOffline: false,
    canOpen: true,
    opened: [],
    told: [],
    asked: [],
    reported: [],
  });
  server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem()]));
  server.resolveBetaLinkReports.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  LISTS.forEach((queryKey) => client.setQueryData(queryKey, []));
});
afterEach(cleanup);

describe('who sees the queue', () => {
  it('is only an admin, and nobody else asks the server for it', async () => {
    app.isAdmin = false;
    await open();
    expect(text()).toBe('Only admins can see this.');
    expect(server.betaLinkReports).not.toHaveBeenCalled();
  });

  it('is decided before anything is said', async () => {
    Object.assign(app, { isAdmin: false, isAsking: true });
    await open();
    expect(screen.getByRole('progressbar')).toBeDefined();
    expect(text()).toBe('');
  });
});

describe('a link in the queue', () => {
  it('has the climb, the board, who posted it, who added it, and the reports', async () => {
    const reports = [
      betaLinkReport({ reason: 'SPAM', note: 'An ad for shoes.' }),
      betaLinkReport({ id: '2', reporter: null }),
      betaLinkReport({ id: '0', reason: 'OTHER', outcome: 'LEAVE_ON' }),
    ];
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ reports })]));
    await open();
    expect(server.betaLinkReports).toHaveBeenCalledWith(20, null);
    expect(text()).toContain('Left Hand FirstKilter@morganclimbsAdded by Sam2 reportsCame in');
    expect(text()).toMatch(/Spam or adsAn ad for shoes\.Kim/);
    expect(text()).toMatch(/Wrong climb, or not climbingDeleted account/);
    expect(text()).toMatch(/Something elseKim · [^·]+ · Left on/);
    expect(text()).not.toContain('Not on this climb any more');
  });

  it('can be from the board’s own list, or of somebody who left or has no name', async () => {
    const nameless = { ...beside, addedBy: { id: 'nameless', displayName: ' ', avatarUrl: null } };
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ addedBy: null, postedBy: null }), nameless]));
    await open();
    expect(text()).toContain('KilterFrom the board’s own list or a deleted account1 report');
    expect(text()).toContain('@kaiAdded by Climber1 report');
  });

  it('can be gone from its climb, and the climb can be gone too', async () => {
    const reports = [betaLinkReport(), betaLinkReport({ id: '0', outcome: 'TAKE_OFF' })];
    const gone = { isOnClimb: false, climbName: null, addedBy: null, postedBy: null, reports };
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem(gone)]));
    await open();
    expect(text()).toContain('Unknown climbKilterNot on this climb any more1 report');
    expect(text()).toContain('Taken off');
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole('button');
    expect(choices.map(({ textContent }) => textContent)).toEqual(['Take it off', 'Close the reports']);
  });

  it('has its picture from our own server, and keeps it out of session replays', async () => {
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ thumbnail: '/static/beta/one.jpg' })]));
    await open();
    const picture = within(screen.getAllByTestId('not in a replay').at(-1)!).getByRole('presentation');
    expect(picture.getAttribute('src')).toMatch(/^https:\/\/api\.test\/static\/beta\/one\.jpg\?size=/);
  });

  it('opens on Instagram or TikTok, whichever it is on, and says which card it is', async () => {
    const unknown = { ...elsewhere, climbName: null, postedBy: null };
    server.betaLinkReports.mockResolvedValue(
      pageOf([linkReviewItem(), beside, elsewhere, { ...unknown, boardType: 'tension' }]),
    );
    await open();
    for (const [name, site, icon] of [
      ['Left Hand First, @morganclimbs', 'Instagram', 'instagram'],
      ['Left Hand First, @kai', 'TikTok', 'tiktok'],
      ['Floats Your Boat, @morganclimbs', 'Instagram', 'instagram'],
      ['Unknown climb', 'Instagram', 'instagram'],
    ]) {
      const picture = screen.getByRole('link', { name, description: `Open on ${site}` });
      expect(within(picture).getByTestId(`icon ${icon}`)).toBeDefined();
      picture.click();
      await settled();
    }
    expect([app.opened, app.told]).toEqual([[REEL, beside.link, elsewhere.link, elsewhere.link], []]);
  });

  it.each([
    ['the phone can’t', REEL, [REEL]],
    ['it is no link to a video', 'https://evil.test/reel/One/', []],
  ])('says so when it does not open because %s', async (_what, link, opened) => {
    app.canOpen = false;
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ link })]));
    await open();
    screen.getByRole('link').click();
    await settled();
    expect([app.opened, app.told]).toEqual([opened, ["Couldn't open this link"]]);
  });

  it('can’t be decided on without a connection', async () => {
    app.isOffline = true;
    await open();
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole<HTMLButtonElement>('button');
    expect(choices.map(({ textContent, disabled }) => [textContent, disabled])).toEqual([
      ['Take it off', true],
      ['Leave it on', true],
    ]);
  });
});

describe('leave it on', () => {
  it('answers the reports they saw on that climb, and only that card goes', async () => {
    const reports = [betaLinkReport({ id: '3' }), betaLinkReport({ id: '8' })];
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ reports }), elsewhere, beside]));
    await open();
    await decideOn(0, 'Leave it on');
    expect(server.resolveBetaLinkReports.mock.calls).toEqual([
      [
        {
          boardType: 'kilter',
          climbUuid: 'story-climb',
          link: REEL,
          decision: 'LEAVE_ON',
          upTo: '8',
          reason: null,
        },
      ],
    ]);
    expect([cards(), text().includes('Floats Your Boat'), text().includes('@kai')]).toEqual([2, true, true]);
    expect(server.betaLinkReports).toHaveBeenCalledTimes(1);
    // Everybody else saw it all along.
    expect(listsAreOld()).toEqual([false, false]);
  });

  it('has to wait for another look when somebody was first', async () => {
    server.resolveBetaLinkReports.mockRejectedValueOnce(refused(CHANGED));
    await open();
    // Its oldest report has an answer now, so on the server it is another item. And a sync wrote its address anew.
    const reports = [betaLinkReport({ id: '7' })];
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ link: elsewhere.link, reports })]));
    await tap('Leave it on');
    expect(text()).toContain('Something new came in. Look again, then decide.');
    expect([app.reported, app.told]).toEqual([[], []]);
    // They can have taken it off.
    expect(listsAreOld()).toEqual([true, true]);
    await tap('Leave it on');
    expect(server.resolveBetaLinkReports).toHaveBeenLastCalledWith(expect.objectContaining({ upTo: '7' }));
    expect(text()).toContain('No links waiting');
  });

  it('says that nothing was saved when somebody else answered and no card is left', async () => {
    server.resolveBetaLinkReports.mockRejectedValueOnce(refused(CHANGED));
    await open();
    server.betaLinkReports.mockResolvedValue(pageOf([]));
    await tap('Leave it on');
    expect(app.told).toEqual(['These reports aren’t waiting any more. Nothing was saved.']);
    expect(listsAreOld()).toEqual([true, true]);
  });

  it('is locked while it saves', async () => {
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem(), beside]));
    const late = onItsWay();
    server.resolveBetaLinkReports.mockReturnValueOnce(late.answer);
    await open();
    const isLocked = () =>
      screen
        .getAllByRole<HTMLButtonElement>('button', { name: /^(Take it off|Leave it on)$/ })
        .map((each) => each.disabled);
    await decideOn(0, 'Leave it on');
    expect(isLocked()).toEqual([true, true, false, false]);
    // The answer for one card leaves the sheet of another one open.
    await decideOn(1, 'Take it off');
    await late.arrive(true);
    expect(sheet().getByRole<HTMLButtonElement>('button', { name: 'Take it off' }).disabled).toBe(false);
    await tap('cancel', sheet());
    expect(isLocked()).toEqual([false, false]);
  });

  it('says so when it did not save', async () => {
    server.resolveBetaLinkReports.mockRejectedValue(new Error('offline'));
    await open();
    await tap('Leave it on');
    expect(text()).toContain('That didn’t save. Try again.');
    expect(app.reported).toEqual([{ tags: { source: 'beta-link-report', op: 'review' } }]);
  });
});

describe('take it off', () => {
  it('asks why, starting at the gravest report that waits', async () => {
    const reports = [
      betaLinkReport({ reason: 'OTHER' }),
      betaLinkReport({ id: '2', reason: 'SPAM' }),
      betaLinkReport({ id: '3', reason: 'NOT_THE_CLIMB' }),
      betaLinkReport({ id: '0', reason: 'DID_NOT_AGREE', outcome: 'LEAVE_ON' }),
    ];
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ reports })]));
    await open();
    await tap('Take it off');
    expect(server.resolveBetaLinkReports).not.toHaveBeenCalled();
    expect(sheet().getByText('Why does it come off?')).toBeDefined();
    expect(sheet().getByText('Left Hand First')).toBeDefined();
    // In the words that whoever added it gets to read.
    expect(
      sheet()
        .getAllByRole('radio')
        .map(({ textContent }) => textContent),
    ).toEqual([
      'Someone in it didn’t agree.',
      'It shows nudity, hate or abuse.',
      'It shows a child or private details.',
      'It’s spam or an ad.',
      'It shows another climb, or no climbing.',
      'It breaks the rules for videos.',
    ]);
    expect(picked()).toBe('It’s spam or an ad.');
  });

  it('comes off every climb for most reasons, and so does every card of that video', async () => {
    // More came in than the card shows. The server answers those too.
    const reports = [betaLinkReport({ reason: 'DID_NOT_AGREE' })];
    server.betaLinkReports.mockResolvedValueOnce(
      pageOf([linkReviewItem({ reports, waitingReports: 60 }), beside], 'next'),
    );
    server.betaLinkReports.mockResolvedValueOnce(pageOf([elsewhere]));
    await open();
    await tap('scroll to the end');
    expect(cards()).toBe(3);
    await decideOn(0, 'Take it off');
    expect(sheet().getByText('It comes off every climb and stays off.')).toBeDefined();
    await tap('Take it off', sheet());
    expect(server.resolveBetaLinkReports).toHaveBeenCalledWith({
      boardType: 'kilter',
      climbUuid: 'story-climb',
      link: REEL,
      decision: 'TAKE_OFF',
      upTo: '1',
      reason: 'DID_NOT_AGREE',
    });
    expect([cards(), text().includes('@kai'), text().includes('@morganclimbs')]).toEqual([1, true, false]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.betaLinkReports).toHaveBeenCalledTimes(2);
    expect(listsAreOld()).toEqual([true, true]);
  });

  it('comes off this climb only when it is the wrong one', async () => {
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem(), elsewhere]));
    await open();
    await decideOn(0, 'Take it off');
    expect(picked()).toBe('It shows another climb, or no climbing.');
    expect(sheet().getByText('It comes off this climb only.')).toBeDefined();
    await tap('Take it off', sheet());
    expect(server.resolveBetaLinkReports).toHaveBeenCalledWith(expect.objectContaining({ reason: 'NOT_THE_CLIMB' }));
    expect([cards(), text().includes('Floats Your Boat')]).toEqual([1, true]);
    expect(listsAreOld()).toEqual([true, true]);
  });

  it('leaves the card with the rest when more waits about this climb than it shows', async () => {
    server.betaLinkReports.mockResolvedValue(pageOf([linkReviewItem({ waitingReports: 60 })]));
    await open();
    await tap('Take it off');
    const rest = linkReviewItem({ reports: [betaLinkReport({ id: '51', note: 'The 51st.' })], isOnClimb: false });
    server.betaLinkReports.mockResolvedValue(pageOf([rest]));
    await tap('Take it off', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toContain('Something new came in. Look again, then decide.');
    expect(text()).toContain('The 51st.');
    // It is off this climb all the same.
    expect(listsAreOld()).toEqual([true, true]);
  });

  it('goes by the reason that the admin picks', async () => {
    await open();
    await tap('Take it off');
    await pick('It shows nudity, hate or abuse.');
    expect(sheet().getByText('It comes off every climb and stays off.')).toBeDefined();
    await tap('Take it off', sheet());
    expect(server.resolveBetaLinkReports).toHaveBeenCalledWith(expect.objectContaining({ reason: 'ABUSE' }));
  });

  it('does not get an answered card back from a reload that was on its way', async () => {
    const first = linkReviewItem({ reports: [betaLinkReport({ reason: 'SPAM' })] });
    server.betaLinkReports.mockResolvedValueOnce(pageOf([first, elsewhere, beside]));
    await open();
    const late = onItsWay<object>();
    server.betaLinkReports.mockReturnValueOnce(late.answer);
    server.betaLinkReports.mockResolvedValue(pageOf([beside]));
    await tap('pull');
    await decideOn(0, 'Take it off');
    await tap('Take it off', sheet());
    await late.arrive(pageOf([first, elsewhere, beside]));
    expect([cards(), text().includes('@kai')]).toEqual([1, true]);
  });

  it('keeps the sheet and the reason when it did not save', async () => {
    server.resolveBetaLinkReports.mockRejectedValue(new Error('offline'));
    await open();
    await tap('Take it off');
    await pick('It’s spam or an ad.');
    await tap('Take it off', sheet());
    expect(sheet().getByText('That didn’t save. Try again.')).toBeDefined();
    expect(picked()).toBe('It’s spam or an ad.');
    expect(listsAreOld()).toEqual([false, false]);
    // That try did arrive, and only its answer was lost.
    server.resolveBetaLinkReports.mockRejectedValue(refused(CHANGED));
    server.betaLinkReports.mockResolvedValue(pageOf([]));
    await tap('Take it off', sheet());
    expect([app.told, screen.queryByRole('dialog')]).toEqual([['These reports aren’t waiting any more.'], null]);
    expect(listsAreOld()).toEqual([true, true]);
  });

  it('says nothing about the last try when the sheet is opened again', async () => {
    server.resolveBetaLinkReports.mockRejectedValue(new Error('offline'));
    await open();
    await tap('Take it off');
    await tap('Take it off', sheet());
    await tap('cancel', sheet());
    expect(text()).toContain('That didn’t save. Try again.');
    await tap('Take it off');
    expect(text()).not.toContain('That didn’t save.');
  });

  it('is locked while it saves, and without a connection', async () => {
    server.resolveBetaLinkReports.mockReturnValue(onItsWay().answer);
    const change = await open();
    await tap('Take it off');
    const send = () => sheet().getByRole<HTMLButtonElement>('button', { name: 'Take it off' });
    const isPickLocked = () => sheet().getAllByRole<HTMLButtonElement>('radio')[0]?.disabled;
    await change({ isOffline: true });
    expect(send().disabled).toBe(true);
    expect(sheet().getByText('Needs a connection')).toBeDefined();
    await change({ isOffline: false });
    expect([send().disabled, isPickLocked()]).toEqual([false, false]);
    await tap('Take it off', sheet());
    expect([send().disabled, isPickLocked()]).toEqual([true, true]);
  });

  it('asks before it throws another reason away', async () => {
    await open();
    await tap('Take it off');
    await tap('cancel', sheet());
    expect([app.asked, screen.queryByRole('dialog')]).toEqual([[], null]);
    await tap('Take it off');
    await pick('It’s spam or an ad.');
    await tap('cancel', sheet());
    expect(app.asked).toEqual(['Discard?']);
  });
});
