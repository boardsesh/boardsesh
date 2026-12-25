// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostStatus } from '../../../lib/video-post/post-queue';

const { phone } = vi.hoisted(() => ({
  phone: { reduceMotion: false, still: null as unknown, turning: [] as string[], breaks: () => {} },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
  withRepeat: (value: unknown) => {
    phone.turning.push('starts');
    return value;
  },
  cancelAnimation: () => phone.turning.push('stops'),
}));
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children: ReactNode }) => <svg data-testid="ring">{children}</svg>,
  Circle: ({ strokeDasharray, strokeDashoffset }: Record<'strokeDasharray' | 'strokeDashoffset', number>) =>
    strokeDasharray ? <circle data-left={strokeDashoffset} /> : null,
}));
vi.mock('expo-image', () => ({
  Image: ({ source, cachePolicy, onError }: ImageGiven) => {
    phone.breaks = onError;
    return <img alt="" data-testid="picture" data-source={JSON.stringify(source)} data-cache={cachePolicy} />;
  },
}));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => phone.reduceMotion }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => [], videoPostActions: {} }));
vi.mock('../use-own-still', () => ({ useOwnStill: (post: unknown) => (post ? phone.still : null) }));
vi.mock('../../play-drawer/BetaVideoCard', () => ({ BetaVideoCard: () => <a href="#reel">the reel</a> }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid="icon">{name}</i> }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { takenDown } from '../../../dev/fixtures/videos';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { HostedVideoCard } from '../HostedVideoCard';
import type { UserVideoItem } from '../use-user-videos';
import { VideoGridCell } from '../VideoGridCell';

type ImageGiven = { source: unknown; cachePolicy?: string; onError: () => void };

const opened = vi.fn();
const ON_CLIMB = { page: 'climb', angle: 40 } as const;
const ON_SHELF = { page: 'climber', isNamedBelow: false } as const;
const label = () => screen.getByRole('button').getAttribute('aria-label');
const words = () => screen.getByRole('button').textContent;
const show = (video: ShownVideo) => render(<HostedVideoCard video={video} on={ON_CLIMB} onOpen={opened} />);
const mineIs = (status: PostStatus) => shownPost(post({ status }));

beforeEach(() => {
  opened.mockClear();
  Object.assign(phone, { reduceMotion: false, still: null, turning: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the card of a video posted here, on a climb', () => {
  it('says whose it is and how long, and opens the player', () => {
    const video = shownRow(row());
    show(video);
    expect(words()).toBe('0:12Kim');
    expect(label()).toBe('Video by Kim, 12 seconds');
    fireEvent.click(screen.getByRole('button'));
    expect(opened).toHaveBeenCalledWith(video);
  });

  it('says the same length as it shows', () => {
    show(shownRow(row({ durationMs: 18_500 })));
    expect(words()).toBe('0:18Kim');
    expect(label()).toBe('Video by Kim, 18 seconds');
  });

  it('shows the angle when it is another than the climb is open at', () => {
    show(shownRow(row({ angle: 25 })));
    expect(words()).toBe('25°0:12Kim');
    expect(label()).toBe('Video by Kim, 25°, 12 seconds');
  });

  it('calls a climber without a name a climber, and leaves out a length nobody knows', () => {
    show(shownRow(row({ climber: { id: 'x', displayName: ' ', avatarUrl: null }, durationMs: null })));
    expect(words()).toBe('Climber');
    expect(label()).toBe('Video by Climber');
  });

  it('never puts the picture on the disk or in a replay, and shows a camera when it does not load', () => {
    show(shownRow(row()));
    const picture = screen.getByTestId('picture');
    expect(picture.parentElement?.getAttribute('data-testid')).toBe('masked');
    expect(picture.getAttribute('data-cache')).toBe('memory');
    // Under the video's own name: the address is signed anew every hour.
    expect(picture.getAttribute('data-source')).toContain('"cacheKey":"climb-video-video-1"');
    act(() => phone.breaks());
    expect(screen.queryByTestId('picture')).toBeNull();
    expect(screen.getByTestId('icon').textContent).toBe('video');
  });

  it('draws its picture without a complaint from React', () => {
    const complained = vi.spyOn(console, 'error').mockImplementation(() => {});
    show(shownRow(row()));
    expect(screen.getByTestId('picture')).toBeTruthy();
    expect(complained).not.toHaveBeenCalled();
    complained.mockRestore();
  });

  it('shows their own frame from this phone until the server has one', () => {
    phone.still = 'from the file';
    show(mineIs(UPLOADING));
    expect(screen.getByTestId('picture').getAttribute('data-source')).toBe('"from the file"');
    expect(screen.getByTestId('picture').parentElement?.getAttribute('data-testid')).toBe('masked');
  });
});

describe("the card of the climber's own video on its way", () => {
  it.each<[PostStatus, string]>([
    [{ kind: 'queued' }, 'Your video, Yours is next up., 20 seconds'],
    [UPLOADING, 'Your video, Posting yours., 20 seconds'],
    [
      { kind: 'waiting-for-signal' },
      'Your video, Waiting for signal. Open Boardsesh when you’re back online., 20 seconds',
    ],
    [{ kind: 'almost-live' }, 'Your video, Almost live. You can close Boardsesh., 20 seconds'],
    [{ kind: 'failed', reason: 'expired', canTryAgain: true }, 'Your video, Yours didn’t post., 20 seconds'],
  ])('says $kind, and never a percentage out loud', (status, spoken) => {
    show(mineIs(status));
    expect(label()).toBe(spoken);
    expect(words()).toMatch(/You$/);
  });

  it('fills its ring as the video goes up, and turns it when there is nothing to count', () => {
    const { rerender } = show(mineIs(UPLOADING));
    const left = () => Number(document.querySelector('circle')?.getAttribute('data-left'));
    const early = left();
    rerender(<HostedVideoCard video={shownPost(post({ percent: 90 }))} on={ON_CLIMB} onOpen={opened} />);
    expect(left()).toBeLessThan(early);
    expect(phone.turning).toEqual([]);
    rerender(<HostedVideoCard video={mineIs({ kind: 'almost-live' })} on={ON_CLIMB} onOpen={opened} />);
    expect(phone.turning).toEqual(['starts']);
  });

  it('stands still for whoever turned motion down', () => {
    phone.reduceMotion = true;
    show(shownRow(myRow({ state: 'PROCESSING' })));
    expect(screen.getByTestId('ring')).toBeTruthy();
    expect(phone.turning).toEqual([]);
  });

  it('stops turning when it goes off screen', () => {
    show(shownRow(myRow({ state: 'PROCESSING' }))).unmount();
    expect(phone.turning).toEqual(['starts', 'stops']);
  });

  it('gets a check for a moment when it goes live in front of them, and then its length', () => {
    vi.useFakeTimers();
    const { rerender } = show(mineIs({ kind: 'almost-live' }));
    rerender(<HostedVideoCard video={mineIs({ kind: 'live' })} on={ON_CLIMB} onOpen={opened} />);
    expect(words()).toBe('videocheck.smallYou');
    act(() => void vi.advanceTimersByTime(2_000));
    expect(words()).toBe('video0:20You');
  });

  it('gets no check for one that was live already', () => {
    show(mineIs({ kind: 'live' }));
    expect(words()).toBe('video0:20You');
  });

  it('gets no check when the card is given another video, which was live all along', () => {
    vi.useFakeTimers();
    const { rerender } = show(mineIs({ kind: 'almost-live' }));
    const next = (video: ShownVideo) => rerender(<HostedVideoCard video={video} on={ON_CLIMB} onOpen={opened} />);
    next(shownRow(row({ id: 'kims' })));
    expect(words()).toBe('0:12Kim');
    // Nor when it scrolls away in the moment of its own check, and comes back later.
    next(mineIs({ kind: 'almost-live' }));
    next(mineIs({ kind: 'live' }));
    expect(words()).toContain('check.small');
    next(shownRow(row({ id: 'kims' })));
    act(() => void vi.advanceTimersByTime(2_000));
    next(mineIs({ kind: 'live' }));
    expect(words()).toBe('video0:20You');
  });

  it('says that it was deleted, which is not what we do', () => {
    show(mineIs({ kind: 'failed', reason: 'removed', canTryAgain: false }));
    expect(label()).toBe('Your video, Yours was deleted., 20 seconds');
  });

  it('is marked when it was taken down', () => {
    show({ ...shownRow(myRow()), stage: takenDown('DID_NOT_AGREE'), seconds: null });
    expect(label()).toBe('Your video, Yours was taken down.');
    expect(words()).toContain('visibility.off');
  });
});

describe("the same card on a climber's own page", () => {
  it('says which climb, because whose it is goes without saying', () => {
    render(<HostedVideoCard video={shownRow(row({ angle: 25 }))} size="compact" on={ON_SHELF} onOpen={opened} />);
    expect(words()).toBe('0:12Floats Your Boat');
    expect(label()).toBe('Video of Floats Your Boat, V3 · 25°, 12 seconds');
  });

  it('has no name to show for a wall they lost', () => {
    const lost = shownRow(myRow({ climbName: null, difficulty: null, posterUrl: null }));
    render(<HostedVideoCard video={lost} on={ON_SHELF} onOpen={opened} />);
    expect(words()).toBe('video0:12');
    expect(label()).toBe('Video of this climb, 40°, 12 seconds');
  });
});

describe('a card in the See all grid', () => {
  const hosted = (video: ShownVideo): UserVideoItem => ({ kind: 'video', key: video.id, video });
  const reel = {
    kind: 'link',
    key: 'reel',
    link: { climbName: 'Proud Mary', betaLink: { angle: 30, link: 'https://www.instagram.com/reel/aaa/' } },
  } as UserVideoItem;
  const cell = (item: UserVideoItem, areLinksNamed = true) =>
    render(<VideoGridCell item={item} areLinksNamed={areLinksNamed} onOpen={opened} />).container.textContent;

  it('has its climb under it, once', () => {
    expect(cell(hosted(shownRow(row())))).toBe('0:12Floats Your BoatV3 · 40°');
    cleanup();
    expect(cell(reel)).toBe('the reelProud Mary30°');
  });

  it('says there how their own is doing', () => {
    expect(cell(hosted(mineIs(UPLOADING)))).toContain('Floats Your BoatPosting, 43%');
    cleanup();
    expect(cell(hosted(mineIs({ kind: 'waiting-for-wifi' })))).toContain('Waiting');
    cleanup();
    expect(cell(hosted({ ...shownRow(myRow()), stage: takenDown('DID_NOT_AGREE') }))).toContain('Taken down');
    cleanup();
    expect(cell(hosted(mineIs({ kind: 'failed', reason: 'removed', canTryAgain: false })))).toContain('Deleted');
  });

  it('stays as it was for whoever only gets links', () => {
    expect(cell(reel, false)).toBe('the reel');
  });

  it('says it of their own as well when they can post and not watch', () => {
    expect(cell(hosted(mineIs(UPLOADING)), false)).toContain('Floats Your BoatPosting, 43%');
    cleanup();
    const failed: PostStatus = { kind: 'failed', reason: 'expired', canTryAgain: true };
    expect(cell(hosted(mineIs(failed)), false)).toContain('Floats Your BoatDidn’t post');
  });
});
