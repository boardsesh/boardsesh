// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLink, Climb } from '@boardsesh/shared-schema';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { SavedComparison } from '../use-comparisons';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
const { phone } = vi.hoisted(() => ({
  phone: {
    on: true,
    saved: [] as SavedComparison[],
    account: 1,
    /** What each visit to the picker comes back with. */
    picks: [] as (Asset[] | Promise<Asset[]> | Error)[],
    limits: [] as number[],
    /** Whether links open, and the ones that were asked for. */
    opens: true,
    links: [] as string[],
    full: false,
    /** Saving waits for this. */
    storing: Promise.resolve(),
    kept: [] as [comparison: Comparison, uris: { a: string; b: string }][],
    discarded: [] as string[],
    tracked: [] as unknown[],
    pushed: [] as unknown[],
    dismissed: () => {},
    os: 'android',
    spoken: [] as string[],
  },
}));
type HostProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  AppState: { currentState: 'active' },
  View: ({ children }: HostProps) => <div>{children}</div>,
  Platform: {
    get OS() {
      return phone.os;
    },
    select: (choices: { default?: unknown }) => choices.default,
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('expo-image-picker', () => ({
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  getPendingResultAsync: async () => null,
  launchImageLibraryAsync: async ({ selectionLimit }: { selectionLimit: number }) => {
    phone.limits.push(selectionLimit);
    const assets = await (phone.picks.shift() ?? null);
    if (assets instanceof Error) {
      throw assets;
    }
    return { canceled: assets === null, assets };
  },
}));
vi.mock('expo-router', () => ({ router: { push: (to: unknown) => phone.pushed.push(to) } }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me', isLoading: false }) }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: (initial: unknown) => useState(initial) };
});
vi.mock('../../../lib/analytics', () => ({
  track: (...event: unknown[]) => phone.tracked.push(event),
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: (message: string) => phone.spoken.push(message) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (account: number) => account === phone.account,
}));
vi.mock('../../../lib/clock', () => ({ nowMs: () => 5000 }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/open-external-link', () => ({
  openValidatedUrl: async (url: string, isValid: (url: string) => boolean) => {
    phone.links.push(url);
    return phone.opens && isValid(url);
  },
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  addComparison: async (comparison: Comparison, uris: { a: string; b: string }, stillWanted: () => boolean) => {
    await phone.storing;
    if (phone.full) {
      throw new Error('no space');
    }
    if (!stillWanted()) {
      return false;
    }
    phone.kept.push([comparison, uris]);
    return true;
  },
  discardVideo: (uri: string) => phone.discarded.push(uri),
  dropOldVideos: async () => {},
  listComparisons: async () => phone.saved.map(({ comparison }) => comparison),
}));
vi.mock('../../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: HostProps) => children,
  useTheme: () => ({ systemColors: {}, selection: {} }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
type Menu = { accessibilityLabel: string; actions: { label: string }[]; onSelectIndex: (index: number) => void };
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ accessibilityLabel, actions, onSelectIndex }: Menu) => (
    <button aria-label={accessibilityLabel} onClick={() => onSelectIndex(0)}>
      {actions.map(({ label }) => label).join()}
    </button>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: HostProps) => <div>{children}</div>,
  insetGroupedRowStyles: {},
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({
    header,
    children,
    visible,
    onFullyDismissed,
  }: HostProps & { header: ReactNode; visible: boolean; onFullyDismissed: () => void }) => {
    phone.dismissed = onFullyDismissed;
    return (
      <section data-testid="sheet" hidden={!visible}>
        {header}
        {children}
      </section>
    );
  },
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    testID,
    disabled,
    onPress,
    accessibilityLabel,
  }: HostProps & { testID: string; disabled: boolean; onPress?: () => void; accessibilityLabel: string }) => (
    <button data-testid={testID} disabled={disabled} onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
type BarButton = { onPress: () => void; disabled?: boolean };
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading, trailing }: { title: string; leading: BarButton; trailing: BarButton }) => (
    <header>
      <h1>{title}</h1>
      <button onClick={leading.onPress} disabled={leading.disabled}>
        cancel
      </button>
      <button onClick={trailing.onPress} disabled={trailing.disabled}>
        compare
      </button>
    </header>
  ),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityLiveRegion }: HostProps & { accessibilityLiveRegion?: 'polite' | 'none' }) => (
    <span aria-live={accessibilityLiveRegion === 'polite' ? 'polite' : undefined}>{children}</span>
  ),
}));
vi.mock('../../play-drawer/BetaVideoCard', () => ({
  BetaVideoCard: ({ link }: { link: BetaLink }) => <p>{link.link}</p>,
}));
vi.mock('../use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.on }));
vi.mock('../use-comparisons', () => ({ savedComparisons: async () => phone.saved }));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { resetRoutePlayerHandoffForTests, useRoutePlayerBusy } from '../../play-drawer/route-player-handoff';
import { CompareReelHost } from '../CompareReelHost';
import { ReelCard } from '../ReelCard';

const REEL = 'https://www.instagram.com/reel/aaa/';
const climb = { uuid: 'abc', name: 'Proud Mary', difficulty: '6c/V5' } as Climb;
const beta = (link = REEL, foreign_username: string | null = 'samclimbs') => ({ link, foreign_username }) as BetaLink;
const mine: Asset = { uri: 'mine.mov', width: 1080, height: 1920, duration: 12000, fileSize: 40_000_000 };
const theirs: Asset = { uri: 'reel.mp4', width: 720, height: 1280, duration: 21000, fileSize: 40_000_000 };

const card = (link = beta()) => <ReelCard link={link} climb={climb} boardName="kilter" angle={40} />;
const page = (link = beta()) => <CompareReelHost>{card(link)}</CompareReelHost>;
const more = (name = 'reel.more @samclimbs') => screen.queryByRole('button', { name });
/** Any button, by its text or its test id. */
const press = (which: HTMLElement | null) =>
  act(async () => {
    fireEvent.click(which as HTMLElement);
  });
const step = (name: 'save' | 'theirs' | 'yours') => screen.getByTestId<HTMLButtonElement>(`compare-reel-${name}`);
const ticked = (name: 'save' | 'theirs' | 'yours') => step(name).querySelector('[data-icon="check.small"]') !== null;
/** What TalkBack reads by itself. */
const live = () => [...document.querySelectorAll('[aria-live]')].map(({ textContent }) => textContent);
const compare = () => screen.getByText<HTMLButtonElement>('compare');
async function openSheet(shown = page()) {
  const view = render(shown);
  await press(more());
  await screen.findByTestId('sheet');
  return view;
}
async function pickBoth() {
  phone.picks = [[theirs], [mine]];
  await press(step('theirs'));
  await press(step('yours'));
}

beforeEach(() => {
  Object.assign(phone, {
    on: true,
    saved: [],
    account: 1,
    picks: [],
    limits: [],
    opens: true,
    links: [],
    full: false,
    storing: Promise.resolve(),
    kept: [],
    discarded: [],
    tracked: [],
    pushed: [],
    os: 'android',
    spoken: [],
  });
});
afterEach(() => {
  cleanup();
  resetRoutePlayerHandoffForTests();
});

describe('a reel on the beta shelf', () => {
  it('can be compared, by the name of whoever posted it', () => {
    render(page());
    expect(more()?.textContent).toBe('reel.compare');
    cleanup();
    render(page(beta(REEL, ' ')));
    expect(more('reel.moreUnknown')).toBeTruthy();
  });

  it('is only a card where comparing is not on offer, and so is a video from anywhere else', () => {
    phone.on = false;
    render(page());
    expect(screen.queryAllByRole('button')).toEqual([]);
    cleanup();
    phone.on = true;
    render(page(beta('https://www.tiktok.com/@u/video/1')));
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('opens the pair that is on the phone already', async () => {
    const { climb: compared } = comparison();
    phone.saved = [
      { comparison: comparison({ id: 'cleared' }), playable: false },
      { comparison: comparison({ id: 'elsewhere', climb: { ...compared, boardName: 'tension' } }), playable: true },
      { comparison: comparison({ id: 'tries', other: { kind: 'try' } }), playable: true },
      { comparison: comparison(), playable: true },
    ];
    render(page());
    await press(more());
    expect(phone.pushed).toEqual([{ pathname: '/compare', params: { id: 'one' } }]);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'reel', source: 'saved', against: 'climber', mode: 'split', moves: 1 }],
    ]);
  });
});

async function startSavingSlowly() {
  const { promise, resolve: saved } = Promise.withResolvers<void>();
  phone.storing = promise;
  const { unmount } = await openSheet();
  await pickBoth();
  await press(compare());
  return { unmount, saved };
}

describe('Compare with this reel', () => {
  it('sends the climber to Instagram, takes both videos, and opens them on lining up', async () => {
    await openSheet();
    expect(screen.getByRole('heading').textContent).toBe('reel.title @samclimbs');
    await press(step('save'));
    expect(phone.links).toEqual([REEL]);
    expect(compare().disabled).toBe(true);
    await pickBoth();
    expect(phone.limits).toEqual([1, 1]);
    await press(compare());

    const [[kept, uris]] = phone.kept;
    expect(kept).toMatchObject({
      id: 'new',
      owner: 'me',
      other: { kind: 'climber', name: '@samclimbs', reel: REEL },
      climb: { boardName: 'kilter', uuid: 'abc', name: 'Proud Mary', difficulty: '6c/V5', angle: 40 },
      mode: 'split',
    });
    // The climber's own is always `a`, whichever was picked first.
    expect(uris).toEqual({ a: 'mine.mov', b: 'reel.mp4' });
    // Not while the sheet is still sliding away.
    expect(phone.pushed).toEqual([]);
    act(() => phone.dismissed());
    expect(phone.pushed).toEqual([{ pathname: '/compare', params: { id: 'new', lineUp: '1' } }]);
    expect(phone.discarded).toEqual([]);
    expect(phone.tracked).toEqual([
      ['Compare Reel Started', { surface: 'reel' }],
      ['Compare Opened', { surface: 'reel', source: 'new', against: 'climber', mode: 'split', moves: 0 }],
    ]);
  });

  it('goes straight to the videos when their moves were lined up before', async () => {
    const { videos } = comparison();
    const known = comparison({
      videos: { a: { ...videos.a, seconds: 12 }, b: { ...videos.b, seconds: 21, width: 720, height: 1280 } },
    });
    phone.saved = [{ comparison: known, playable: false }];
    await openSheet();
    await pickBoth();
    await press(compare());
    act(() => phone.dismissed());
    expect(phone.pushed).toEqual([{ pathname: '/compare', params: { id: 'one' } }]);
  });

  it('says so when Instagram does not open', async () => {
    phone.opens = false;
    await openSheet();
    await press(step('save'));
    expect(step('save').textContent).toContain('reel.unopened');
    phone.opens = true;
    await press(step('save'));
    expect(step('save').textContent).toContain('reel.saveHow');
  });

  it('swaps a video for the one picked instead, and lets go of both when the sheet is closed', async () => {
    await openSheet();
    await pickBoth();
    phone.picks = [[{ ...theirs, uri: 'other.mp4' }]];
    await press(step('theirs'));
    expect(phone.discarded).toEqual(['reel.mp4']);
    // Looking again without picking anything changes nothing.
    await press(step('theirs'));
    expect(phone.discarded).toEqual(['reel.mp4']);
    await press(screen.getByText('cancel'));
    act(() => phone.dismissed());
    expect(phone.discarded).toEqual(['reel.mp4', 'mine.mov', 'other.mp4']);
    expect([phone.kept, phone.pushed]).toEqual([[], []]);
  });

  it('says what went wrong with a video, and keeps the other one', async () => {
    await openSheet();
    phone.picks = [[mine], [{ ...theirs, duration: null }], new Error('no signal')];
    await press(step('yours'));
    await press(step('theirs'));
    // On the row that was tapped: at large text sizes the top of the sheet is out of view.
    expect(live()).toEqual(['reel.unreadable', 'reel.picked 0:12']);
    expect(step('theirs').textContent).toContain('reel.unreadable');
    expect(step('yours').textContent).toContain('reel.picked 0:12');
    expect(phone.discarded).toEqual(['reel.mp4']);
    await press(step('theirs'));
    expect(step('theirs').textContent).toContain('reel.failed');
    expect(phone.tracked.slice(1)).toEqual([
      ['Compare Pick Failed', { reason: 'unreadable' }],
      ['Compare Pick Failed', { reason: 'error' }],
    ]);
    phone.picks = [[theirs]];
    await press(step('theirs'));
    expect(step('theirs').textContent).toContain('reel.picked 0:21');
    expect(compare().disabled).toBe(false);
  });

  it('asks for both again when there is no room to keep them', async () => {
    phone.full = true;
    await openSheet();
    await pickBoth();
    await press(compare());
    expect([step('theirs').textContent, step('yours').textContent]).toEqual([
      expect.stringContaining('reel.failed'),
      expect.stringContaining('reel.failed'),
    ]);
    // Said once, for both.
    expect(live()).toEqual(['reel.failed']);
    expect(phone.discarded).toEqual(['mine.mov', 'reel.mp4']);
    expect([ticked('theirs'), ticked('yours'), compare().disabled]).toEqual([false, false, true]);
    expect(screen.getByTestId('sheet').hidden).toBe(false);
  });

  it('does not delete the files from under a pair that is being saved', async () => {
    const { unmount, saved } = await startSavingSlowly();
    unmount();
    expect(phone.discarded).toEqual([]);
    await act(async () => saved());
    expect(phone.kept).toHaveLength(1);
    // Nobody is there to see it.
    expect(phone.tracked).toEqual([['Compare Reel Started', { surface: 'reel' }]]);
  });

  it('lets nothing else be picked while a video is on its way', async () => {
    await openSheet();
    let arrive = (_asset: Asset) => {};
    phone.picks = [new Promise<Asset[]>((resolve) => (arrive = (asset) => resolve([asset])))];
    await press(step('theirs'));
    expect(live()).toEqual(['reel.getting']);
    // The one that is loading isn't dimmed, but a tap on it does nothing.
    expect([step('theirs').disabled, step('yours').disabled]).toEqual([false, true]);
    await press(step('theirs'));
    expect(phone.limits).toEqual([1]);
    expect(step('save').disabled).toBe(false);
    await act(async () => arrive(theirs));
    expect([step('theirs').disabled, step('yours').disabled]).toEqual([false, false]);
  });

  it('forgets a video the climber wanted another one for, when that one is no use', async () => {
    for (const another of [[{ ...theirs, uri: 'other.mp4', duration: null }], new Error('no signal')]) {
      phone.discarded = [];
      await openSheet();
      await pickBoth();
      phone.picks = [another];
      await press(step('theirs'));
      expect([ticked('theirs'), ticked('yours'), compare().disabled]).toEqual([false, true, true]);
      expect(phone.discarded).toContain('reel.mp4');
      cleanup();
    }
  });

  it('reads out nothing when the climber comes back without a video', async () => {
    await openSheet();
    await press(step('theirs'));
    // An answer this fast is asked for once more, because Android can turn a picker down by itself.
    expect(phone.limits).toEqual([1, 1]);
    expect(live()).toEqual([]);
  });

  it('is still there when the player next to it goes away', async () => {
    const tabs = (player: boolean) => <CompareReelHost isPane>{player ? card() : null}</CompareReelHost>;
    const { rerender } = await openSheet(tabs(true));
    await pickBoth();
    rerender(tabs(false));
    expect(screen.getByTestId('sheet').hidden).toBe(false);
    expect([phone.discarded, compare().disabled]).toEqual([[], false]);
  });

  it('starts empty when it is opened again before it has slid away', async () => {
    await openSheet();
    await pickBoth();
    await press(screen.getByText('cancel'));
    await press(more());
    expect(phone.discarded).toEqual(['mine.mov', 'reel.mp4']);
    expect(step('theirs').textContent).toContain('reel.theirsHow');
    expect(compare().disabled).toBe(true);
  });

  it('reads out what became of a video on an iPhone, where nothing does so by itself', async () => {
    phone.os = 'ios';
    await openSheet();
    phone.picks = [[theirs], [{ ...mine, duration: null }]];
    await press(step('theirs'));
    await press(step('yours'));
    expect(phone.spoken).toEqual(['reel.theirs. reel.picked 0:21', 'reel.yours. reel.unreadable']);
  });

  it('keeps the player open under it when an iPhone Duo is unfolded, and only the player', async () => {
    const Busy = () => <output>{useRoutePlayerBusy(true) ? 'busy' : 'idle'}</output>;
    const player = (isPane: boolean) => (
      <>
        <Busy />
        <CompareReelHost isPane={isPane}>{card()}</CompareReelHost>
      </>
    );
    await openSheet(player(false));
    expect(screen.getByRole('status').textContent).toBe('busy');
    await press(screen.getByText('cancel'));
    act(() => phone.dismissed());
    expect(screen.getByRole('status').textContent).toBe('idle');
    cleanup();
    await openSheet(player(true));
    expect(screen.getByRole('status').textContent).toBe('idle');
  });

  it("saves nothing for the last climber once someone else's account is in use", async () => {
    await openSheet();
    await pickBoth();
    phone.account = 2;
    await press(compare());
    expect(phone.kept).toEqual([]);
  });

  it('saves nothing and opens nothing when they sign out while the videos are being saved', async () => {
    const { saved } = await startSavingSlowly();
    phone.account = 2;
    await act(async () => saved());
    expect(phone.kept).toEqual([]);
    expect(phone.pushed).toEqual([]);
    expect(phone.discarded).toEqual(['mine.mov', 'reel.mp4']);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
