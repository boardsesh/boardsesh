// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../lib/video-compare/comparison';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';

const phone = vi.hoisted(() => ({
  saved: null as Comparison | null,
  userId: 'me',
  goes: (_state: 'active' | 'background') => {},
  closePicker: () => {},
  missing: [] as string[],
  writes: [] as unknown[],
  tracked: [] as unknown[],
}));

type HostProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  View: function View({ children, onLayout }: HostProps & { onLayout?: (event: unknown) => void }) {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 400, height: 600 } } }), [onLayout]);
    return <div>{children}</div>;
  },
  ActivityIndicator: () => null,
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  AppState: {
    addEventListener: (_event: string, listener: typeof phone.goes) => {
      phone.goes = listener;
      return { remove: () => {} };
    },
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: () => {} },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-reanimated', async () => (await import('./fake-reanimated')).reanimated);
vi.mock('expo-video', async () => (await import('./fake-video')).expoVideo);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: function PostHogMaskView({
    children,
    onLayout,
  }: HostProps & { onLayout?: (event: unknown) => void }) {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 400, height: 600 } } }), [onLayout]);
    return <div data-testid="masked">{children}</div>;
  },
}));
// No build can share yet, and what it takes then has its own tests.
vi.mock('../CompareShareButton', () => ({ CompareShareButton: () => null }));
vi.mock('../use-share-comparison', () => ({ useShareComparison: () => ({ making: null }) }));
vi.mock('../../../../modules/video-cut/src/pair', () => ({ isPairExportAvailable: () => false }));
vi.mock('../SharingPage', () => ({ SharingPage: () => null }));
vi.mock('../../../lib/attempts/use-archive', () => {
  const openVideo = (id: string) => ({
    opened: Promise.resolve({ uri: 'file:///' + id }),
    onProgress: () => {},
    release: () => {},
  });
  const archive = { owner: 'me', current: () => true, openVideo, links: { latest: async () => undefined } };
  return { useArchive: () => archive };
});
vi.mock('../../attempts/use-may-fetch', () => ({ useMayFetch: () => async () => true }));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../attempts/CantPlay', () => ({ CantPlay: () => null }));
vi.mock('../use-compare-tries-on', () => ({ useCompareTriesOn: () => true }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: phone.userId, isLoading: false }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: HostProps) => <span>{children}</span> }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  readComparison: async (_id: string, owner: string) => (phone.saved?.owner === owner ? phone.saved : null),
  updateComparison: async (saved: unknown) => void phone.writes.push(saved),
  videoUri: ({ file }: { file: string }) => (phone.missing.includes(file) ? null : `file:///${file}`),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key),
  }),
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V5' }) }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties?: unknown) => phone.tracked.push(properties ? [name, properties] : [name]),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => false }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
/** Two tries are picked in the phone's own picker, a reel and a try in a sheet of ours. */
function usePicker() {
  const [picking, setPicking] = useState(false);
  const pick = useCallback(async () => {
    setPicking(true);
    phone.closePicker = () => setPicking(false);
  }, []);
  return { picking, pick };
}
vi.mock('../use-compare-tries', () => ({ useCompareTries: () => usePicker() }));
vi.mock('../use-pick-theirs', () => ({ usePickTheirs: () => ({ isPicking: false, pick: null }) }));
vi.mock('../use-compare-hosted', () => ({
  useCompareHosted: () => ({ isGetting: false, cancel: () => {}, start: () => {} }),
}));
vi.mock('../use-compare-reel-sheet', () => ({
  useCompareReelSheet: () => {
    const { picking, pick } = usePicker();
    return { open: pick, sheet: null, isOpen: picking };
  },
}));
vi.mock('../CompareStage', () => ({ CompareStage: () => <div data-testid="both" /> }));
vi.mock('../CompareVideo', () => ({
  CompareVideo: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <div>{`showing ${accessibilityLabel}`}</div>
  ),
}));
vi.mock('../CompareNames', () => ({ CompareNames: () => null }));
vi.mock('../LineUpStrips', () => ({
  LineUpStrips: ({ seek }: { seek: Record<'a' | 'b', (to: number) => void> }) => (
    <button
      onClick={() => {
        seek.a(12);
        seek.b(15);
      }}
    >
      stop both
    </button>
  ),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({
    title,
    leading,
    trailing,
  }: {
    title: string;
    leading: { onPress: () => void };
    trailing: { label: string; onPress: () => void };
  }) => (
    <div>
      <h1>{title}</h1>
      <button onClick={leading.onPress}>cancel</button>
      <button onClick={trailing.onPress}>{trailing.label}</button>
    </div>
  ),
}));
vi.mock('../LineUpScrubber', () => ({ LineUpScrubber: () => null }));
vi.mock('../../BottomActionBar', () => ({
  BottomActionBar: ({ actions }: { actions: { title: string; onPress: () => void }[] }) =>
    actions.map(({ title, onPress }) => (
      <button key={title} onClick={onPress}>
        {title}
      </button>
    )),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../CompareScrubber', () => ({
  CompareScrubber: ({
    total,
    dots,
    onGrab,
    onSeek,
    onRelease,
  }: {
    total: number;
    dots: number[];
    onGrab: () => void;
    onSeek: (to: number) => void;
    onRelease: () => void;
  }) => (
    <button
      data-dots={dots.join()}
      onClick={() => {
        onGrab();
        onSeek(total);
        onRelease();
      }}
    >
      drag to the end
    </button>
  ),
}));
vi.mock('../CompareTopBar', () => ({
  CompareTopBar: ({
    title,
    subtitle,
    menu,
  }: {
    title: string;
    subtitle: string | null;
    menu: { label: string; onSelect: () => void }[];
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {menu.map(({ label, onSelect }) => (
        <button key={label} onClick={onSelect}>
          {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../CompareTransport', () => ({
  CompareTransport: ({ disabled, phase, onToggle }: { disabled: boolean; phase: string; onToggle: () => void }) => (
    <button disabled={disabled} onClick={onToggle}>
      {phase}
    </button>
  ),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({
    options,
    selectedKey,
    onSelect,
  }: {
    options: { key: string; label: string }[];
    selectedKey: string;
    onSelect: (key: string) => void;
  }) => (
    <div>
      {options.map(({ key, label }) => (
        <button key={key} aria-pressed={key === selectedKey} onClick={() => onSelect(key)}>
          {label}
        </button>
      ))}
    </div>
  ),
}));

import { CompareScreen } from '../CompareScreen';
import { becomes, newest, players, reports } from './fake-video';

async function open(saved: Comparison) {
  phone.saved = saved;
  render(<CompareScreen id={saved.id} onClose={() => {}} onPicked={() => {}} />);
  await screen.findByText(saved.climb.name);
  // On a busy machine the screen shows before it listens.
  await waitFor(() => expect(players.map(({ heard }) => heard)).toEqual([true, true]));
}

beforeEach(() => {
  Object.assign(phone, { saved: null, userId: 'me', missing: [], writes: [], tracked: [] });
  players.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('CompareScreen', () => {
  it('waits for both videos before it lets anyone press play', async () => {
    await open(comparison());
    expect(screen.getByText('V5 · video:compare.angle 40')).toBeTruthy();
    becomes('mine.mov', 'readyToPlay');
    expect(screen.getByRole('button', { name: 'paused' }).hasAttribute('disabled')).toBe(true);
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByRole('button', { name: 'paused' }));
    expect(screen.getByRole('button', { name: 'running' })).toBeTruthy();
  });

  it('remembers the layout and a flipped video', async () => {
    await open(comparison());
    fireEvent.click(screen.getByRole('button', { name: 'compare.ghost' }));
    fireEvent.click(screen.getByRole('button', { name: 'compare.flip @samclimbs' }));
    expect(screen.getByText('compare.flipYours')).toBeTruthy();
    expect(phone.writes.at(-1)).toMatchObject({
      mode: 'ghost',
      videos: { a: { flipped: false }, b: { flipped: true } },
    });
  });

  it('shows one climber at a time when the phone can not play both, and switches at the same move', async () => {
    const { videos, moves } = comparison();
    await open(
      comparison({
        videos: { a: videos.a, b: { ...videos.b, seconds: 40 } },
        moves: [{ ...moves[0], at: { a: 5, b: 25 } }],
      }),
    );
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'error');
    expect(screen.queryByTestId('both')).toBeNull();
    expect(phone.tracked).toEqual([]);
    expect(screen.getByText('compare.oneAtATime')).toBeTruthy();
    expect(screen.getByText('showing compare.you')).toBeTruthy();

    // Five seconds after the hold in one video is five seconds after it in the other.
    becomes('mine.mov', 'readyToPlay');
    // It lands at the start first. Until then a report from anywhere else is left over.
    reports('mine.mov', 0, 10);
    fireEvent.click(screen.getByRole('button', { name: '@samclimbs' }));
    expect(screen.getByText('showing @samclimbs')).toBeTruthy();
    // Nothing the last video said counts for this one.
    expect(screen.getByRole('button', { name: 'paused' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('drag to the end').dataset.dots).toBe('25');
    becomes('theirs.mp4', 'readyToPlay', 40);
    expect(newest('theirs.mp4').currentTime).toBeCloseTo(30);
  });

  it('goes on with new players when the system took the videos away in the background', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    reports('mine.mov', 0, 4);
    reports('theirs.mp4', 0, 6);
    const before = newest('mine.mov');
    vi.useFakeTimers();
    act(() => phone.goes('background'));
    becomes('mine.mov', 'error');
    act(() => {
      phone.goes('active');
      vi.runAllTimers();
    });
    expect(screen.getByTestId('both')).toBeTruthy();
    expect(newest('mine.mov')).not.toBe(before);
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    expect(newest('mine.mov').currentTime).toBeCloseTo(4);
    // Broken again in full view, it is this phone that can't.
    becomes('theirs.mp4', 'error');
    expect(screen.queryByTestId('both')).toBeNull();
  });

  it('stops the clock when something else stops a video', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    reports('mine.mov', 0);
    reports('theirs.mp4', 0);
    fireEvent.click(screen.getByRole('button', { name: 'paused' }));
    vi.useFakeTimers();
    act(() => {
      // Only this one plays. The other try has a shorter run-up and starts later.
      newest('theirs.mp4').playing = false;
      newest('theirs.mp4').emit('playingChange');
      vi.runAllTimers();
    });
    expect(screen.getByRole('button', { name: 'paused' })).toBeTruthy();
  });

  it('holds the last frame when the scrubber is let go at the end', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByRole('button', { name: 'paused' }));
    fireEvent.click(screen.getByText('drag to the end'));
    expect(screen.queryByRole('button', { name: 'running' })).toBeNull();
    expect(newest('theirs.mp4').currentTime).toBeCloseTo(20);
  });

  it('lines up a move, keeps it, and plays on from there', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.start' }));
    expect(screen.getByRole('heading', { name: 'lineUp.title' })).toBeTruthy();
    // The same players, moved one by one.
    fireEvent.click(screen.getByText('stop both'));
    expect([newest('mine.mov').currentTime, newest('theirs.mp4').currentTime]).toEqual([12, 15]);
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.here' }));
    expect(phone.writes.at(-1)).toMatchObject({ moves: [{ at: { a: 5, b: 7 } }, { id: 'new', at: { a: 12, b: 15 } }] });
    expect(phone.tracked).toEqual([['Compare Move Lined Up', { mode: 'split', moves: 2 }]]);
    // Still lining up, until the climber is done.
    expect(screen.getByRole('heading', { name: 'lineUp.title' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'actions.done' }));
    expect(phone.tracked).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Proud Mary' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'running' })).toBeTruthy();
    expect(players).toHaveLength(2);
    expect([newest('mine.mov').currentTime, newest('theirs.mp4').currentTime]).toEqual([12, 15]);
  });

  it('opens on lining up when it is asked to, once', async () => {
    phone.saved = comparison({ moves: [] });
    render(<CompareScreen id="one" startLiningUp onClose={() => {}} onPicked={() => {}} />);
    await waitFor(() => expect(players.map(({ heard }) => heard)).toEqual([true, true]));
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByText('stop both'));
    fireEvent.click(screen.getByRole('button', { name: 'actions.done' }));
    expect(screen.queryByText('stop both')).toBeNull();
  });

  it('comes back to the same moment, and not to lining up, when no other videos were picked', async () => {
    phone.saved = comparison({ other: { kind: 'try' }, moves: [] });
    render(<CompareScreen id="one" startLiningUp onClose={() => {}} onPicked={() => {}} />);
    await waitFor(() => expect(players.map(({ heard }) => heard)).toEqual([true, true]));
    const loaded = () => {
      becomes('mine.mov', 'readyToPlay');
      becomes('theirs.mp4', 'readyToPlay');
    };
    loaded();
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    reports('mine.mov', 0, 4);
    reports('theirs.mp4', 0, 4);
    const before = newest('mine.mov');

    fireEvent.click(screen.getByRole('button', { name: 'compare.pickOthers' }));
    expect(screen.queryByTestId('both')).toBeNull();
    expect(screen.getAllByText('offer.getting')).toHaveLength(1);
    act(() => phone.closePicker());
    await waitFor(() => expect(newest('mine.mov').heard).toBe(true));
    expect(newest('mine.mov')).not.toBe(before);
    // Straight back to the picker, before the new players have loaded anything.
    fireEvent.click(screen.getByRole('button', { name: 'compare.pickOthers' }));
    act(() => phone.closePicker());
    await waitFor(() => expect(newest('mine.mov').heard).toBe(true));
    loaded();
    expect(screen.getByRole('heading', { name: 'Proud Mary' })).toBeTruthy();
    expect(newest('mine.mov').currentTime).toBeCloseTo(4);
  });

  it('does not try both videos again after a look at the picker, on a phone that can not play both', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'error');
    fireEvent.click(screen.getByRole('button', { name: '@samclimbs' }));
    becomes('theirs.mp4', 'readyToPlay');
    // The hold comes two seconds later in this one, so that is where it starts.
    reports('theirs.mp4', 2, 9);
    fireEvent.click(screen.getByRole('button', { name: 'compare.pickOthers' }));
    act(() => phone.closePicker());
    expect(screen.queryByTestId('both')).toBeNull();
    // Whose video it was and where, too.
    expect(screen.getByText('showing @samclimbs')).toBeTruthy();
    await waitFor(() => expect(newest('theirs.mp4').heard).toBe(true));
    becomes('theirs.mp4', 'readyToPlay');
    expect(newest('theirs.mp4').currentTime).toBeCloseTo(9);
    expect(phone.tracked).toEqual([]);
  });

  it('keeps both videos out of session recordings', async () => {
    await open(comparison());
    expect(screen.getByTestId('masked').contains(screen.getByTestId('both'))).toBe(true);
    becomes('mine.mov', 'error');
    expect(screen.getByTestId('masked').contains(screen.getByText('showing compare.you'))).toBe(true);
  });

  it('plays library trims on relative clocks through seeks, Line up and the one-player fallback', async () => {
    const { videos } = comparison();
    await open(
      comparison({
        moves: [],
        rate: 0.5,
        videos: {
          a: { ...videos.a, attempt: { id: 'first', startMs: 4000 }, file: '', seconds: 15 },
          b: { ...videos.b, attempt: { id: 'second', startMs: 2000 }, file: '', seconds: 16 },
        },
      }),
    );
    becomes('first', 'readyToPlay', 30);
    becomes('second', 'readyToPlay', 30);
    const spots = () => [newest('first').currentTime, newest('second').currentTime];
    expect(spots()).toEqual([4, 2]);
    fireEvent.click(screen.getByText('drag to the end'));
    expect(spots()).toEqual([19, 18]);
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.start' }));
    fireEvent.click(screen.getByText('stop both'));
    expect(spots()).toEqual([16, 17]);
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.here' }));
    expect(phone.writes.at(-1)).toMatchObject({ moves: [{ at: { a: 12, b: 15 } }] });
    fireEvent.click(screen.getByRole('button', { name: 'actions.done' }));
    becomes('second', 'error');
    becomes('first', 'readyToPlay', 30);
    fireEvent.click(screen.getByText('drag to the end'));
    expect(newest('first').currentTime).toBe(19);
  });

  it('opens for the account that made it only', async () => {
    Object.assign(phone, { saved: comparison(), userId: 'someone-else' });
    render(<CompareScreen id="one" onClose={() => {}} onPicked={() => {}} />);
    expect(await screen.findByText('compare.missing')).toBeTruthy();
  });

  it('says so when a video is gone or there is nothing to open', async () => {
    phone.saved = comparison();
    phone.missing = ['theirs.mp4'];
    const { unmount } = render(<CompareScreen id="one" onClose={() => {}} onPicked={() => {}} />);
    expect(await screen.findByText('compare.missing')).toBeTruthy();
    unmount();
    render(<CompareScreen id={null} onClose={() => {}} onPicked={() => {}} />);
    await waitFor(() => expect(screen.getByText('compare.missing')).toBeTruthy());
    expect(phone.writes).toEqual([]);
  });
});
