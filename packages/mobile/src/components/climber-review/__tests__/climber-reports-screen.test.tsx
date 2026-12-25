// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  isAdmin: true,
  isAsking: false,
  isOffline: false,
  account: 1,
  told: [] as string[],
  asked: [] as string[],
  answer: true,
  pushed: [] as unknown[],
  reported: [] as unknown[],
}));
const server = vi.hoisted(() => ({
  climberReports: vi.fn(),
  resolveClimberReports: vi.fn(),
  setClimbVideoPosting: vi.fn(),
}));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const RefreshControl = ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>pull</button>;
  return { ...reactNative, RefreshControl };
});
vi.mock('expo-router', () => ({ router: { push: (href: unknown) => app.pushed.push(href) } }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: 'div' }));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose, dirty }: { onClose: () => void; dirty: boolean }) => ({
    requestClose: () => (dirty ? app.asked.push('Discard?') : onClose()),
  }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: ({ message }: Error, context: unknown) => app.reported.push(message, context),
}));
vi.mock('../../../lib/graphql/hooks/use-is-admin', () => ({
  useIsAdmin: () => ({ isAdmin: app.isAdmin, isLoading: app.isAsking }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../lib/user-reports/climber-report-requests', () => server);
vi.mock('../../../lib/video-post/climb-video-report-requests', () => server);
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return app.answer;
    },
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
vi.mock('../../Icon', () => ({ Icon: () => null }));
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
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { climberReport, climberReviewItem } from '../../../dev/fixtures/climber-reviews';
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
import { ClimberReportsScreen } from '../ClimberReportsScreen';

const robin = climberReviewItem({ climber: { id: 'robin', displayName: 'Robin' } });
const kai = climberReviewItem({ climber: { id: 'kai', displayName: 'Kai' } });
let client = new QueryClient();
const field = () => sheet().getByRole<HTMLTextAreaElement>('textbox', { name: 'What did you do?' });
const write = (words: string) => fireEvent.change(field(), { target: { value: words } });
const canSave = () => !sheet().getByRole<HTMLButtonElement>('button', { name: 'Dealt with' }).disabled;
const isInQueue = (...names: string[]) => names.map((name) => text().includes(name));

async function open() {
  const page = () => (
    <QueryClientProvider client={client}>
      <ClimberReportsScreen />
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
    account: 1,
    told: [],
    asked: [],
    answer: true,
    pushed: [],
    reported: [],
  });
  server.climberReports.mockResolvedValue(pageOf([climberReviewItem()]));
  server.resolveClimberReports.mockResolvedValue(true);
  server.setClimbVideoPosting.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(cleanup);

describe('who sees the queue', () => {
  it('is only an admin, and nobody else asks the server for it', async () => {
    app.isAdmin = false;
    await open();
    expect(text()).toBe('Only admins can see this.');
    expect(server.climberReports).not.toHaveBeenCalled();
  });

  it('is decided before anything is said', async () => {
    Object.assign(app, { isAdmin: false, isAsking: true });
    await open();
    expect(screen.getByRole('progressbar')).toBeDefined();
    expect(text()).toBe('');
  });
});

describe('a climber in the queue', () => {
  it('has what was reported, by whom, what they wrote and what they saw', async () => {
    const reports = [
      climberReport({ reason: 'NAME_OR_PICTURE', note: 'Look at it.', nameThen: 'Mo', pictureChanged: true }),
      climberReport({ id: '2', reporter: null }),
    ];
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports })]));
    await open();
    expect(text()).toContain('2 reports');
    expect(text()).toContain("isn't OKLook at it.Was called Mo thenNew picture since thenKim");
    expect(text()).toMatch(/Bullying or threatsDeleted account/);
    expect(text().match(/Was called/g)).toHaveLength(1);
  });

  it('says what was done about the ones that were answered, and what an admin wrote down', async () => {
    const answered = climberReport({ id: '2', outcome: 'DEALT_WITH', adminNote: 'Asked them to stop.' });
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports: [climberReport(), answered] })]));
    await open();
    expect(text()).toMatch(/Kim · [^·]+ · Dealt withAsked them to stop\./);
    expect(text()).toContain('1 report');
  });

  it('leads to their profile, over the queue', async () => {
    await open();
    await tap("View Morgan's profile");
    expect(app.pushed).toEqual([{ pathname: '/moderation/climber/[userId]', params: { userId: 'morgan' } }]);
  });

  it('has the ways to decide in one menu', async () => {
    await open();
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole('button');
    expect(choices.map(({ textContent }) => textContent)).toEqual([
      'Dealt with',
      'Nothing to do',
      'Stop Morgan posting',
    ]);
  });

  it('can be without a name', async () => {
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ climber: { displayName: '  ' } })]));
    await open();
    expect(screen.getByRole('button', { name: 'Stop Climber posting' })).toBeDefined();
    await tap('Dealt with');
    expect(sheet().getByText('Climber')).toBeDefined();
  });

  it('can’t be decided on without a connection', async () => {
    app.isOffline = true;
    await open();
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole<HTMLButtonElement>('button');
    expect(choices.map(({ disabled }) => disabled)).toEqual([true, true, true]);
  });
});

describe('nothing to do', () => {
  it('answers the reports they saw, and the card goes', async () => {
    const reports = [climberReport({ id: '3' }), climberReport({ id: '8' })];
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports }), robin]));
    await open();
    await decideOn(0, 'Nothing to do');
    expect(server.resolveClimberReports).toHaveBeenCalledWith('morgan', 'NOTHING_TO_DO', '8', null);
    expect(isInQueue('Morgan', 'Robin')).toEqual([false, true]);
    expect(server.climberReports).toHaveBeenCalledTimes(1);
  });

  it('leaves the card with the rest when more waits than it shows', async () => {
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ waitingReports: 60 })]));
    await open();
    server.climberReports.mockResolvedValue(
      pageOf([climberReviewItem({ reports: [climberReport({ id: '51', note: 'The 51st.' })] })]),
    );
    await tap('Nothing to do');
    expect(text()).toContain('The 51st.');
    expect(text()).toContain('Something new came in. Look again, then decide.');
    // What they answered was saved, so nothing is said when the rest is gone after it.
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ waitingReports: 60 })]));
    await tap('pull');
    server.climberReports.mockResolvedValue(pageOf([]));
    await tap('Nothing to do');
    expect([app.told, text().includes('No climbers waiting')]).toEqual([[], true]);
  });

  it('has to wait for another look when somebody was first', async () => {
    server.resolveClimberReports.mockRejectedValueOnce(refused('CLIMBER_REPORTS_CHANGED'));
    await open();
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports: [climberReport({ id: '7' })] })]));
    await tap('Nothing to do');
    expect(text()).toContain('Something new came in. Look again, then decide.');
    expect(app.reported).toEqual([]);
    await tap('Nothing to do');
    expect(server.resolveClimberReports).toHaveBeenLastCalledWith('morgan', 'NOTHING_TO_DO', '7', null);
    expect(text()).toContain('No climbers waiting');
  });

  it('says so when it did not save', async () => {
    server.resolveClimberReports.mockRejectedValue(refused('INTERNAL_SERVER_ERROR'));
    await open();
    await tap('Nothing to do');
    expect(screen.getByText('That didn’t save. Try again.')).toBeDefined();
    const about = { tags: { source: 'climber-report', op: 'review' } };
    expect(app.reported).toEqual(['GraphQL request failed: INTERNAL_SERVER_ERROR', about]);
  });
});

describe('dealt with', () => {
  it('needs a few words about what they did', async () => {
    await open();
    await tap('Dealt with');
    expect(server.resolveClimberReports).not.toHaveBeenCalled();
    expect(sheet().getByText('Morgan')).toBeDefined();
    expect(sheet().getByText('Only admins read this.')).toBeDefined();
    expect(sheet().queryByRole('radio')).toBeNull();
    expect(canSave()).toBe(false);
    write('   ');
    expect(canSave()).toBe(false);
    write('  Talked to them. ');
    await tap('Dealt with', sheet());
    expect(server.resolveClimberReports).toHaveBeenCalledWith('morgan', 'DEALT_WITH', '1', 'Talked to them.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toContain('No climbers waiting');
  });

  it('takes no more than the server does', async () => {
    await open();
    await tap('Dealt with');
    write('a'.repeat(600));
    expect(field().value).toHaveLength(500);
  });

  it('keeps the sheet and the words when it did not save', async () => {
    server.resolveClimberReports.mockRejectedValue(new Error('offline'));
    await open();
    await tap('Dealt with');
    write('Talked to them.');
    await tap('Dealt with', sheet());
    expect(sheet().getByText('That didn’t save. Try again.')).toBeDefined();
    expect(field().value).toBe('Talked to them.');
  });

  it('has them read what came in first, and keeps what they wrote', async () => {
    server.resolveClimberReports.mockRejectedValueOnce(refused('CLIMBER_REPORTS_CHANGED'));
    await open();
    await tap('Dealt with');
    write('Talked to them.');
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports: [climberReport({ id: '7' })] })]));
    await tap('Dealt with', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toContain('Something new came in. Look again, then decide.');
    await tap('Dealt with');
    expect(field().value).toBe('Talked to them.');
    expect(text()).not.toContain('Something new came in.');
    await tap('Dealt with', sheet());
    expect(server.resolveClimberReports).toHaveBeenLastCalledWith('morgan', 'DEALT_WITH', '7', 'Talked to them.');
    // Reported again later, it starts empty.
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports: [climberReport({ id: '9' })] })]));
    await tap('pull');
    await tap('Dealt with');
    expect(field().value).toBe('');
  });

  it('says that nothing was saved when somebody else answered and no card is left', async () => {
    server.resolveClimberReports.mockRejectedValueOnce(refused('CLIMBER_REPORTS_CHANGED'));
    await open();
    await tap('Dealt with');
    write('Talked to them.');
    server.climberReports.mockResolvedValue(pageOf([]));
    await tap('Dealt with', sheet());
    expect(app.told).toEqual(['These reports aren’t waiting any more. Nothing was saved.']);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toContain('No climbers waiting');
  });

  it('can’t say that nothing was saved when the try before that got no answer', async () => {
    server.resolveClimberReports.mockRejectedValueOnce(new Error('offline'));
    await open();
    await tap('Dealt with');
    write('Talked to them.');
    await tap('Dealt with', sheet());
    // That one did arrive.
    server.resolveClimberReports.mockRejectedValueOnce(refused('CLIMBER_REPORTS_CHANGED'));
    server.climberReports.mockResolvedValue(pageOf([]));
    await tap('Dealt with', sheet());
    expect([app.told, screen.queryByRole('dialog')]).toEqual([['These reports aren’t waiting any more.'], null]);
  });

  it('keeps what they wrote for when the climber turns up further down', async () => {
    server.resolveClimberReports.mockRejectedValueOnce(refused('CLIMBER_REPORTS_CHANGED'));
    await open();
    await tap('Dealt with');
    write('Talked to them.');
    server.climberReports.mockResolvedValueOnce(pageOf([robin], 'next'));
    await tap('Dealt with', sheet());
    expect([app.told.length, ...isInQueue('Morgan', 'Robin')]).toEqual([1, false, true]);
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem({ reports: [climberReport({ id: '99' })] })]));
    await tap('scroll to the end');
    await decideOn(1, 'Dealt with');
    expect(field().value).toBe('Talked to them.');
  });

  it('is locked while it saves, and without a connection', async () => {
    server.resolveClimberReports.mockReturnValue(onItsWay().answer);
    const change = await open();
    await tap('Dealt with');
    write('Talked to them.');
    await change({ isOffline: true });
    expect(canSave()).toBe(false);
    expect(sheet().getByText('Needs a connection')).toBeDefined();
    await change({ isOffline: false });
    expect([canSave(), field().disabled]).toEqual([true, false]);
    await tap('Dealt with', sheet());
    expect([canSave(), field().disabled]).toEqual([false, true]);
  });

  it('asks before it throws their words away', async () => {
    await open();
    await tap('Dealt with');
    write('Talked');
    await tap('cancel', sheet());
    expect(app.asked).toEqual(['Discard?']);
    write('');
    await tap('cancel', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the queue', () => {
  it('has one card for somebody who is on two pages, and asks for one page at a time', async () => {
    server.climberReports.mockResolvedValueOnce(pageOf([climberReviewItem()], 'next'));
    server.climberReports.mockResolvedValueOnce(pageOf([climberReviewItem(), robin]));
    await open();
    expect(server.climberReports).toHaveBeenCalledTimes(1);
    await tap('scroll to the end');
    expect(server.climberReports.mock.calls).toEqual([
      [20, null],
      [20, 'next'],
    ]);
    expect(screen.getAllByRole('group', { name: 'Decide' })).toHaveLength(2);
    await tap('scroll to the end');
    expect(server.climberReports).toHaveBeenCalledTimes(2);
  });

  it('goes on to the next page once every card on this one was answered', async () => {
    const next = onItsWay<object>();
    server.climberReports.mockResolvedValueOnce(pageOf([climberReviewItem()], 'next'));
    server.climberReports.mockReturnValueOnce(next.answer);
    await open();
    await tap('Nothing to do');
    expect(server.climberReports).toHaveBeenLastCalledWith(20, 'next');
    // Nobody is on the page now, and somebody still waits.
    expect(screen.getByRole('progressbar')).toBeDefined();
    expect(text()).not.toContain('No climbers waiting');
    await next.arrive(pageOf([robin]));
    expect(text()).toContain('Robin');
  });

  it.each([
    ['the next page', 'scroll to the end', [[20, 'next']], pageOf([kai])],
    ['a reload', 'pull', [[20, null]], pageOf([climberReviewItem(), robin], 'next')],
  ])('does not get an answered card back from %s that was on its way', async (_what, ask, asked, before) => {
    server.climberReports.mockResolvedValueOnce(pageOf([climberReviewItem(), robin], 'next'));
    await open();
    const late = onItsWay<object>();
    server.climberReports.mockReturnValueOnce(late.answer);
    // Asked again after the answer, the server no longer has Morgan.
    server.climberReports.mockImplementation(async (_size, cursor) =>
      cursor ? pageOf([kai]) : pageOf([robin], 'next'),
    );
    await tap(ask);
    await decideOn(0, 'Nothing to do');
    await late.arrive(before);
    expect(isInQueue('Morgan', 'Robin', 'Kai')).toEqual([false, true, ask !== 'pull']);
    expect(server.climberReports.mock.calls.slice(2)).toEqual(asked);
  });

  it('is asked for again by the next account', async () => {
    const change = await open();
    server.climberReports.mockResolvedValue(pageOf([robin]));
    await change({ account: 2 });
    expect(isInQueue('Morgan', 'Robin')).toEqual([false, true]);
  });

  it('tries the next page once, and then offers to', async () => {
    server.climberReports.mockResolvedValueOnce(pageOf([climberReviewItem()], 'next'));
    // It takes a moment, so the page knows that it is loading before it fails.
    server.climberReports.mockImplementation(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('broken')), 5)),
    );
    await open();
    await tap('Nothing to do');
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(server.climberReports).toHaveBeenCalledTimes(2);
    expect(text()).toContain('The reports didn’t load.');
    server.climberReports.mockResolvedValue(pageOf([robin]));
    await tap('Try again');
    expect(text()).toContain('Robin');
  });

  it('says when nobody waits', async () => {
    server.climberReports.mockResolvedValue(pageOf([]));
    await open();
    expect(text()).toContain('No climbers waiting');
  });
});

describe('posting videos', () => {
  it('is stopped after a question, and the card stays', async () => {
    await open();
    await tap('Stop Morgan posting');
    expect(app.asked).toEqual(['Stop Morgan posting?']);
    expect(server.setClimbVideoPosting).toHaveBeenCalledWith('morgan', false);
    expect(text()).toContain('Morgan can’t post videos');
    await tap('Let Morgan post');
    expect(server.setClimbVideoPosting).toHaveBeenLastCalledWith('morgan', true);
    expect(text()).not.toContain('can’t post videos');
    expect(server.resolveClimberReports).not.toHaveBeenCalled();
  });

  it('stays as it is when the admin thinks better of it', async () => {
    app.answer = false;
    await open();
    await tap('Stop Morgan posting');
    expect(server.setClimbVideoPosting).not.toHaveBeenCalled();
  });

  it('is one at a time, and says so when it did not save', async () => {
    let fail = (_error: Error) => {};
    server.setClimbVideoPosting.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    server.climberReports.mockResolvedValue(pageOf([climberReviewItem(), robin]));
    await open();
    await tap('Stop Morgan posting');
    const isOff = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled;
    const nothing = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Nothing to do' });
    expect([isOff('Stop Morgan posting'), isOff('Stop Robin posting')]).toEqual([true, true]);
    // Robin's reports can be answered meanwhile, Morgan's can't.
    expect(nothing.map(({ disabled }) => disabled)).toEqual([true, false]);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    fail(new Error('offline'));
    await settled();
    expect(app.told).toEqual(['That didn’t save. Try again.']);
    expect(isOff('Stop Morgan posting')).toBe(false);
  });
});
