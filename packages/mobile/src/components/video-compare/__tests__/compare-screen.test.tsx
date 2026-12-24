// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../lib/video-compare/comparison';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';

type Report = { currentTime: number; status: string; isPlaying: boolean };
type Listener = (report: Report) => void;

const phone = vi.hoisted(() => ({
  saved: null as Comparison | null,
  userId: 'me',
  goes: (_state: 'active' | 'background') => {},
  missing: [] as string[],
  writes: [] as unknown[],
  players: [] as {
    source: string;
    status: string;
    at: number;
    playing: boolean;
    heard: boolean;
    emit: (event: string) => void;
  }[],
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
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-native-reanimated', () => ({
  Easing: { linear: (progress: number) => progress },
  useSharedValue: <Value,>(initial: Value) =>
    useState(() => ({
      value: initial,
      get() {
        return this.value;
      },
    }))[0],
  withTiming: (target: unknown) => target,
}));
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
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: phone.userId, isLoading: false }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: HostProps) => <span>{children}</span> }));
vi.mock('expo-video', () => {
  class Player {
    status = 'loading';
    duration = 0;
    at = 0;
    playing = false;
    playbackRate = 1;
    private readonly listeners = new Map<string, Set<Listener>>();
    constructor(public source: string) {
      phone.players.push(this);
    }
    get heard() {
      return this.listeners.size > 0;
    }
    get currentTime() {
      return this.at;
    }
    set currentTime(to: number) {
      this.at = to;
    }
    play() {
      this.playing = true;
    }
    pause() {
      this.playing = false;
    }
    addListener(event: string, listener: Listener) {
      const known = this.listeners.get(event) ?? new Set();
      this.listeners.set(event, known.add(listener));
      return { remove: () => known.delete(listener) };
    }
    emit(event: string) {
      this.listeners
        .get(event)
        ?.forEach((listener) => listener({ currentTime: this.at, status: this.status, isPlaying: this.playing }));
    }
  }
  return {
    // Like the real one: a new source goes into the same player, which still tells about the old one until it has loaded.
    useVideoPlayer: (source: string, setup: (player: Player) => void) => {
      const [player] = useState(() => {
        const made = new Player(source);
        setup(made);
        return made;
      });
      useEffect(() => {
        player.source = source;
      }, [player, source]);
      return player;
    },
    VideoView: () => null,
  };
});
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
vi.mock('../CompareStage', () => ({ CompareStage: () => <div data-testid="both" /> }));
vi.mock('../CompareVideo', () => ({
  CompareVideo: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <div>{`showing ${accessibilityLabel}`}</div>
  ),
}));
vi.mock('../CompareNames', () => ({ CompareNames: () => null }));
vi.mock('../LineUpStrips', () => ({
  LineUpStrips: ({ onSeek }: { onSeek: Record<'a' | 'b', (to: number) => void> }) => (
    <button
      onClick={() => {
        onSeek.a(12);
        onSeek.b(15);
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
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, trailing }: { title: string; trailing: { label: string; onPress: () => void } }) => (
    <div>
      <h1>{title}</h1>
      <button onClick={trailing.onPress}>{trailing.label}</button>
    </div>
  ),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: () => {} }));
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

const newest = (file: string) => {
  const player = phone.players.filter(({ source }) => source.endsWith(file)).at(-1);
  if (!player) {
    throw new Error(`no player for ${file}`);
  }
  return player;
};
/** Reports from a player, one after the other. */
const reports = (file: string, ...times: number[]) =>
  act(() => {
    times.forEach((at) => {
      newest(file).at = at;
      newest(file).emit('timeUpdate');
    });
  });
const becomes = (file: string, status: 'readyToPlay' | 'error', duration = 20) =>
  act(() => {
    Object.assign(newest(file), { status, duration });
    newest(file).emit('statusChange');
  });
async function open(saved: Comparison) {
  phone.saved = saved;
  render(<CompareScreen id={saved.id} onClose={() => {}} />);
  await screen.findByText(saved.climb.name);
  // On a busy machine the screen shows before it listens.
  await waitFor(() => expect(phone.players.map(({ heard }) => heard)).toEqual([true, true]));
}

beforeEach(() => {
  Object.assign(phone, { saved: null, userId: 'me', missing: [], writes: [], players: [] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('CompareScreen', () => {
  it('waits for both videos before it lets anyone press play', async () => {
    await open(comparison());
    expect(screen.getByText('V5 · compare.angle 40')).toBeTruthy();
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
    expect(newest('theirs.mp4').at).toBeCloseTo(30);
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
    expect(newest('mine.mov').at).toBeCloseTo(4);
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
    expect(newest('theirs.mp4').at).toBeCloseTo(20);
  });

  it('lines up a move, keeps it, and plays on from there', async () => {
    await open(comparison());
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.start' }));
    expect(screen.getByRole('heading', { name: 'lineUp.title' })).toBeTruthy();
    // The same players, moved one by one.
    fireEvent.click(screen.getByText('stop both'));
    expect([newest('mine.mov').at, newest('theirs.mp4').at]).toEqual([12, 15]);
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.save' }));
    expect(phone.writes.at(-1)).toMatchObject({ moves: [{ at: { a: 5, b: 7 } }, { id: 'new', at: { a: 12, b: 15 } }] });
    expect(screen.getByRole('heading', { name: 'Proud Mary' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'running' })).toBeTruthy();
    expect(phone.players).toHaveLength(2);
    expect([newest('mine.mov').at, newest('theirs.mp4').at]).toEqual([12, 15]);
  });

  it('opens on lining up when it is asked to, once', async () => {
    phone.saved = comparison();
    render(<CompareScreen id="one" startLiningUp onClose={() => {}} />);
    await waitFor(() => expect(phone.players.map(({ heard }) => heard)).toEqual([true, true]));
    becomes('mine.mov', 'readyToPlay');
    becomes('theirs.mp4', 'readyToPlay');
    fireEvent.click(screen.getByText('stop both'));
    fireEvent.click(screen.getByRole('button', { name: 'lineUp.save' }));
    expect(screen.queryByText('stop both')).toBeNull();
  });

  it('keeps both videos out of session recordings', async () => {
    await open(comparison());
    expect(screen.getByTestId('masked').contains(screen.getByTestId('both'))).toBe(true);
    becomes('mine.mov', 'error');
    expect(screen.getByTestId('masked').contains(screen.getByText('showing compare.you'))).toBe(true);
  });

  it('opens for the account that made it only', async () => {
    Object.assign(phone, { saved: comparison(), userId: 'someone-else' });
    render(<CompareScreen id="one" onClose={() => {}} />);
    expect(await screen.findByText('compare.missing')).toBeTruthy();
  });

  it('says so when a video is gone or there is nothing to open', async () => {
    phone.saved = comparison();
    phone.missing = ['theirs.mp4'];
    const { unmount } = render(<CompareScreen id="one" onClose={() => {}} />);
    expect(await screen.findByText('compare.missing')).toBeTruthy();
    unmount();
    render(<CompareScreen id={null} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('compare.missing')).toBeTruthy());
    expect(phone.writes).toEqual([]);
  });
});
