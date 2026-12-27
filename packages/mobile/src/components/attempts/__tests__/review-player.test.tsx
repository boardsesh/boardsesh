// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, type ReactNode, useImperativeHandle, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import type { ReviewClip } from '../../../lib/attempts/review';
import { readClips, type ReadClip } from '../../../lib/attempts/review-groups';
import type { Archive } from '../../../lib/attempts/use-archive';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { fitFilm, ReviewPlayer } from '../ReviewPlayer';
import { ReviewStrip } from '../ReviewStrip';

type Wrapper = { children?: ReactNode };
const centered = vi.hoisted(() => vi.fn());
const phone = vi.hoisted(() => ({
  goes: (_state: 'active' | 'background') => {},
  says: vi.fn(),
  confirm: vi.fn<() => Promise<boolean>>(),
  network: { type: 'wifi', details: null } as { type: string; details: null },
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: phone.says }));
vi.mock('react-native', () => ({
  View: ({ children }: Wrapper) => <div>{children}</div>,
  ActivityIndicator: () => null,
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, goes: typeof phone.goes) => {
      phone.goes = goes;
      return { remove: () => {} };
    },
  },
  FlatList: function FlatList({
    data,
    renderItem,
    ref,
  }: {
    data: ReadClip[];
    renderItem: (row: { item: ReadClip; index: number }) => ReactNode;
    ref: Ref<{ scrollToIndex: typeof centered }>;
  }) {
    useImperativeHandle(ref, () => ({ scrollToIndex: centered }));
    return data.map((item, index) => <Fragment key={item.clip.id}>{renderItem({ item, index })}</Fragment>);
  },
}));
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('expo-video', async () => (await import('../../video-compare/__tests__/fake-video')).expoVideo);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: Wrapper) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fields?: Record<string, number>) => (fields ? [key, ...Object.values(fields)].join(' ') : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {} }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: Wrapper) => <span>{children}</span> }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../LargeContentViewer', () => ({ LargeContentViewer: ({ children }: Wrapper) => children }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('@react-native-community/netinfo', () => ({ default: { fetch: async () => phone.network } }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../CantPlay', () => ({
  CantPlay: ({ code, again, onRemove }: { code: string; again: () => void; onRemove?: () => void }) => (
    <>
      <button onClick={again}>{'out of reach: ' + code}</button>
      <button onClick={onRemove}>remove</button>
    </>
  ),
}));
vi.mock('../AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    accessibilityLabel,
    accessibilityState,
    children,
    disabled,
    onPress,
  }: Wrapper & {
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean };
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  ),
}));
vi.mock('../../video-compare/CompareScrubber', () => ({
  CompareScrubber: ({
    onSeek,
    onGrab,
    onRelease,
    accessibilityLabel,
  }: {
    onSeek: (to: number) => void;
    onGrab: () => void;
    onRelease: () => void;
    accessibilityLabel: string;
  }) => (
    <button
      aria-label={accessibilityLabel}
      onClick={() => {
        onGrab();
        onSeek(8.5);
        onRelease();
      }}
    />
  ),
}));

const clip: ReviewClip = {
  id: 'one',
  addedAt: 1,
  filmedMs: null,
  durationMs: 20000,
  bytes: 1000,
  width: 320,
  height: 480,
  project: null,
  outcome: null,
};
const current = vi.fn(() => true);
const uri = vi.fn((id: string): string | null => 'file:///' + id + '.mp4');
const archive = { current, uri } as unknown as Archive;
const onTime = vi.fn();
const read = (clips: ReviewClip[]) => readClips(clips, new Map(), new Map());
const props = { archive, clip, active: true, initialTime: 0, onTime, autoPlay: true };
const name = (label: string) => screen.getByRole('button', { name: label });
beforeEach(() => {
  players.length = 0;
  vi.clearAllMocks();
  current.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('review playback', () => {
  it('lets scrubbing leave a cue but never enter another climber’s part', () => {
    const onControl = vi.fn<(control?: { pauseAt: () => number }) => void>();
    const { unmount } = render(
      <ReviewPlayer {...props} endingLoop={[13, 15.5]} turnRange={[10, 19]} onControl={onControl} />,
    );
    expect(onControl).not.toHaveBeenCalled();
    becomes('one.mp4', 'readyToPlay');
    const player = newest('one.mp4');
    expect(player.currentTime).toBe(13);
    expect(screen.queryByRole('button', { name: 'compare.loop' })).toBeNull();
    fireEvent.click(name('compare.position'));
    expect(player.currentTime).toBe(10);
    act(() => {
      expect(onControl.mock.lastCall?.[0]?.pauseAt()).toBe(10);
    });
    unmount();
    expect(onControl).toHaveBeenLastCalledWith(undefined);
  });

  it('switches from a five-second finish to a cut and back to the original without leaving the player', () => {
    const { rerender } = render(<ReviewPlayer {...props} endingLoop={[13, 18]} />);
    const finish = newest('one.mp4');
    becomes('one.mp4', 'readyToPlay');
    expect(finish.currentTime).toBe(13);
    rerender(<ReviewPlayer {...props} trimmed endingLoop={[3, 19]} />);
    const cut = newest('one.mp4');
    becomes('one.mp4', 'readyToPlay');
    expect(finish.heard).toBe(false);
    expect(cut.currentTime).toBe(3);
    reports('one.mp4', 3, 18.95, 19.02);
    expect(cut.currentTime).toBe(3);
    rerender(<ReviewPlayer {...props} />);
    becomes('one.mp4', 'readyToPlay');
    expect(cut.heard).toBe(false);
    expect(newest('one.mp4').currentTime).toBe(0);
    expect(screen.queryByRole('button', { name: 'compare.loop' })).toBeNull();
  });

  it('keeps a prior playhead while offering the newly found ending', () => {
    render(<ReviewPlayer {...props} initialTime={4} autoPlay={false} endingLoop={[13, 18]} />);
    const player = newest('one.mp4');
    becomes('one.mp4', 'readyToPlay');
    expect(player.currentTime).toBe(4);
    reports('one.mp4', 4);
    expect(name('compare.loop').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(name('compare.loop'));
    expect(player.currentTime).toBe(13);
  });

  it('loops an estimated ending and releases the loop when scrubbing the original', () => {
    render(<ReviewPlayer {...props} endingLoop={[13, 18]} />);
    const player = newest('one.mp4');
    becomes('one.mp4', 'readyToPlay');
    expect(player.currentTime).toBe(13);
    reports('one.mp4', 13, 17.95, 18.02);
    expect(player.currentTime).toBe(13);
    expect(name('compare.loop').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(name('compare.position'));
    expect(name('compare.loop').getAttribute('aria-pressed')).toBe('false');
    expect(player.currentTime).toBe(8.5);
    fireEvent.click(name('compare.loop'));
    expect(player.currentTime).toBe(13);
    expect(player.muted).toBe(true);
  });
  it('masks the player, starts muted, scrubs at half speed and remembers the precise last frame', () => {
    const { unmount } = render(<ReviewPlayer {...props} initialTime={4} />);
    const player = newest('one.mp4');
    expect(screen.getByTestId('masked').querySelector('button')).toBeTruthy();
    expect(player.muted).toBe(true);
    becomes('one.mp4', 'readyToPlay');
    expect(player.currentTime).toBe(4);
    reports('one.mp4', 4);
    expect(player.playing).toBe(true);
    fireEvent.click(name('compare.speed'));
    expect(player.playbackRate).toBe(0.5);
    fireEvent.click(name('compare.position'));
    expect(player.currentTime).toBe(8.5);
    reports('one.mp4', 8.5, 9.1, 9.28);
    expect(player.playing).toBe(true);
    unmount();
    expect(onTime).toHaveBeenLastCalledWith(9.28);
    expect(player.heard).toBe(false);
  });

  it('offers the same double-speed review as Compare tries', () => {
    render(<ReviewPlayer {...props} />);
    becomes('one.mp4', 'readyToPlay');
    reports('one.mp4', 0);
    for (const rate of [0.5, 0.25, 2, 1]) {
      fireEvent.click(name('compare.speed'));
      expect(newest('one.mp4').playbackRate).toBe(rate);
    }
  });

  it('respects manual play, pauses behind the climb picker and does not restart when it closes', () => {
    const { rerender } = render(<ReviewPlayer {...props} autoPlay={false} />);
    becomes('one.mp4', 'readyToPlay');
    reports('one.mp4', 0);
    const player = newest('one.mp4');
    expect(player.playing).toBe(false);
    fireEvent.click(name('compare.play'));
    expect(player.playing).toBe(true);
    rerender(<ReviewPlayer {...props} active={false} />);
    expect(player.playing).toBe(false);
    rerender(<ReviewPlayer {...props} />);
    expect(player.playing).toBe(false);
    fireEvent.click(name('compare.play'));
    act(() => player.emit('playToEnd'));
    fireEvent.click(name('compare.playAgain'));
    expect(player.currentTime).toBe(0);
  });

  it('reopens paused at the same frame if the phone reclaims the decoder in the background', () => {
    vi.useFakeTimers();
    render(<ReviewPlayer {...props} />);
    becomes('one.mp4', 'readyToPlay');
    reports('one.mp4', 0, 3.25);
    const first = newest('one.mp4');
    act(() => phone.goes('background'));
    expect(first.playing).toBe(false);
    becomes('one.mp4', 'error');
    act(() => {
      phone.goes('active');
      vi.advanceTimersByTime(1100);
    });
    expect(first.heard).toBe(false);
    const next = newest('one.mp4');
    expect(next).not.toBe(first);
    becomes('one.mp4', 'readyToPlay');
    expect(next.currentTime).toBe(3.25);
    expect(next.playing).toBe(false);
  });

  it('shows a safe message for missing or corrupt files and never opens a retired archive', () => {
    current.mockReturnValue(false);
    const { rerender } = render(<ReviewPlayer {...props} />);
    expect(uri).not.toHaveBeenCalled();
    current.mockReturnValue(true);
    uri.mockReturnValueOnce(null);
    rerender(<ReviewPlayer {...props} />);
    expect(players).toHaveLength(0);
    expect(screen.getByText('compare.failed')).toBeTruthy();
    rerender(<ReviewPlayer {...props} />);
    becomes('one.mp4', 'error');
    expect(screen.getByText('compare.failed')).toBeTruthy();
    expect(document.body.textContent).not.toContain('file:');
    expect(onTime).not.toHaveBeenCalled();
  });

  it('announces the position and outcome, centers the active clip and blocks selection while saving', () => {
    const clips: ReviewClip[] = [
      clip,
      { ...clip, id: 'two', outcome: 'try' },
      {
        ...clip,
        id: 'three',
        outcome: 'send',
        project: {
          climbName: 'Crown',
          climbUuid: 'crown',
          boardName: 'kilter',
          angle: 40,
          isMirror: false,
          sessionId: null,
          layoutId: 1,
          tickUuid: null,
        },
      },
    ];
    const onChoose = vi.fn();
    const strip = { archive, readings: read(clips), currentId: 'two', onChoose };
    const { rerender } = render(<ReviewStrip {...strip} disabled={false} compact />);
    expect(centered).toHaveBeenCalledWith({ index: 1, animated: false, viewPosition: 0.5 });
    expect(name('bulk.position 2 3, bulk.attempt, bulk.choose').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(name('bulk.position 2 3, bulk.attempt, bulk.choose'));
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(name('bulk.position 3 3, bulk.ascent, Crown'));
    expect(onChoose).toHaveBeenCalledWith('three');
    const damaged = clips.map((item) => ({ ...item, missing: item.id === 'three' }));
    rerender(<ReviewStrip {...strip} readings={read(damaged)} disabled />);
    expect(name('bulk.position 3 3, attempts.missing, Crown')).toBeTruthy();
    fireEvent.click(name('bulk.position 1 3, bulk.unreviewed'));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
});

describe('a video that stays in their own photos', () => {
  const onRemove = vi.fn();
  beforeEach(() => {
    phone.confirm.mockReset();
    phone.network = { type: 'wifi', details: null };
    onRemove.mockReset();
  });
  const linked: ReviewClip = { ...clip, bytes: 1, link: 'here', version: 'first' };
  const show = () => {
    const { asked, openVideo } = fakeOpenings();
    const from = { current, uri: () => null, key: 'mine', openVideo } as unknown as Archive;
    const player = (shown: ReviewClip, trimmed = false) => (
      <ReviewPlayer
        archive={from}
        clip={shown}
        trimmed={trimmed}
        endingLoop={trimmed ? [3, 19] : undefined}
        active
        initialTime={0}
        autoPlay={false}
        onTime={onTime}
        onRemove={onRemove}
      />
    );
    const view = render(player(linked));
    return {
      asked,
      unmount: view.unmount,
      shows: (next: ReviewClip, trimmed = false) => view.rerender(player(next, trimmed)),
    };
  };

  it('previews a trim and restores the original without opening Photos again', async () => {
    const { asked, shows } = show();
    await act(async () => asked[0].opens('file:///photos/one.mp4'));
    shows(linked, true);
    becomes('one.mp4', 'readyToPlay');
    expect(newest('one.mp4').currentTime).toBe(3);
    shows(linked);
    becomes('one.mp4', 'readyToPlay');
    expect(newest('one.mp4').currentTime).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0].release).not.toHaveBeenCalled();
  });

  it('asks before it goes to iCloud, says how far that is and can be stopped', async () => {
    const { asked } = show();
    expect(asked[0].network).toBe(false);
    await act(async () => asked[0].fails('cloud'));
    await act(async () => void fireEvent.click(screen.getByText('linked.fetch')));
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(asked[1].network).toBe(true);
    phone.says.mockClear();
    act(() => asked[1].progress(0.1));
    act(() => asked[1].progress(0.5));
    expect(screen.getByText('linked.fetching 50')).toBeTruthy();
    expect(phone.says.mock.calls).toEqual([['linked.fetchingSpoken']]);
    fireEvent.click(screen.getByText('actions.cancel'));
    expect(asked[1].release).toHaveBeenCalled();
    await act(async () => asked[2].fails('cloud'));
    expect(screen.getByText('linked.inCloud')).toBeTruthy();
    // Without signal it says so, out loud too, instead of coming back to the same screen.
    await act(async () => void fireEvent.click(screen.getByText('linked.fetch')));
    await act(async () => asked[3].fails('offline'));
    expect(screen.getByText('linked.offline')).toBeTruthy();
    expect(phone.says).toHaveBeenLastCalledWith('linked.offline');
  });

  it('does not use mobile data without a yes', async () => {
    phone.network = { type: 'cellular', details: null };
    phone.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { asked } = show();
    await act(async () => asked[0].fails('cloud'));
    await act(async () => void fireEvent.click(screen.getByText('linked.fetch')));
    expect(asked).toHaveLength(1);
    await act(async () => void fireEvent.click(screen.getByText('linked.fetch')));
    expect(asked[1].network).toBe(true);
  });

  it('plays it from where it is, opens it anew after an edit and lets go of each', async () => {
    const { asked, shows, unmount } = show();
    await act(async () => asked[0].opens('file:///photos/one.mp4'));
    expect(newest('one.mp4')).toBeTruthy();
    shows({ ...linked, version: 'second' });
    expect(asked[0].release).toHaveBeenCalled();
    await act(async () => asked[1].fails('gone'));
    fireEvent.click(screen.getByText('remove'));
    expect(onRemove).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('out of reach: gone'));
    expect(asked[2].network).toBe(false);
    unmount();
    expect(asked[2].release).toHaveBeenCalled();
  });
});

describe('movie framing', () => {
  it.each([
    [300, 520, 9 / 16, 292.5, 520],
    [350, 500, 16 / 9, 350, 196.875],
    [340, 240, 1, 240, 240],
    [300, 450, 2 / 3, 300, 450],
  ])('keeps the whole movie inside %i × %i at ratio %f', (width, height, ratio, shownWidth, shownHeight) => {
    expect(fitFilm(width, height, ratio)).toEqual({ width: shownWidth, height: shownHeight });
  });
});
