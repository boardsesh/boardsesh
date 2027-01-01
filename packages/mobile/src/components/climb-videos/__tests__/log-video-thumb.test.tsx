// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type TapConfig = { block?: unknown; maxDuration: number; maxDistance: number; onActivate: () => void };
type Drawn = { source: unknown; cachePolicy?: string; recyclingKey?: string };
const { phone } = vi.hoisted(() => ({
  phone: { taps: [] as TapConfig[], mounted: [] as unknown[], still: null as unknown, archive: null as unknown },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', () => ({ runOnJS: (run: () => void) => run }));
vi.mock('react-native-gesture-handler', () => ({
  useTapGesture: (config: TapConfig) => {
    phone.taps.push(config);
    return config;
  },
  GestureDetector: ({ gesture, children }: { gesture: unknown; children: ReactNode }) => {
    phone.mounted.push(gesture);
    return <div data-testid="own-tap">{children}</div>;
  },
}));
vi.mock('expo-image', () => ({
  Image: ({ source, cachePolicy, recyclingKey }: Drawn) => (
    <img
      alt=""
      data-testid="poster"
      data-source={JSON.stringify(source)}
      data-cache={cachePolicy}
      data-key={recyclingKey}
    />
  ),
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string } }) => <i data-testid="still">{attempt.id}</i>,
}));
vi.mock('../use-own-still', () => ({ useOwnStill: (post: unknown) => (post ? phone.still : null) }));
vi.mock('../VideoRing', () => ({
  VideoRing: ({ percent }: { percent: number | null }) => <i data-testid="ring">{String(percent)}</i>,
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid="icon">{name}</i> }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import type { Attempt } from '../../../lib/attempts/types';
import { myRow, post } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { joinLogVideos, type LogVideos } from '../../../lib/climb-videos/log-videos';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import type { PostView } from '../../../lib/video-post/post-views';
import { LogVideoThumb } from '../LogVideoThumb';
import { RowTapContext, type RowTap } from '../row-tap';
import { useLogVideoWords } from '../use-log-video-words';

const joined = (
  rows: ClimbVideo[],
  clips: Attempt[] = [],
  posts: PostView[] = [],
  audience: LogVideos['audience'] = null,
): LogVideos => {
  const videos = joinLogVideos({
    rows,
    clips,
    posts,
    logs: ['log-1'],
    audience,
    isAnswered: true,
    gone: new Set(),
    isOwn: true,
  });
  if (!videos) {
    throw new Error('Nothing to draw');
  }
  return videos;
};
const onOpen = vi.fn();
const ROW_TAP = { name: "the row's tap" } as unknown as RowTap;

function Thumb({ videos }: { videos: LogVideos }) {
  return <LogVideoThumb videos={videos} edgeColor="#000" onOpen={onOpen} label={useLogVideoWords()(videos).button} />;
}
const show = (videos: LogVideos, rowTap: RowTap | null = null) =>
  render(
    <RowTapContext value={rowTap}>
      <Thumb videos={videos} />
    </RowTapContext>,
  );
const icons = () => screen.queryAllByTestId('icon').map(({ textContent }) => textContent);
const said = (videos: LogVideos) => {
  show(videos);
  const label = screen.getByRole('button').getAttribute('aria-label');
  cleanup();
  return label;
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { taps: [], mounted: [], still: null, archive: { owner: 'me' } });
});
afterEach(cleanup);

describe('the tap on a picture inside a swipe row', () => {
  it('goes before the tap of the row, and is no button that would let the row go off with it', () => {
    show(joined([myRow()]), ROW_TAP);
    expect(screen.queryByRole('button')).toBeNull();
    const [tap] = phone.taps;
    // `block`: the row's tap waits for this one to fail.
    expect(tap).toMatchObject({ block: ROW_TAP, maxDuration: 300, maxDistance: 15 });
    expect(phone.mounted).toEqual([tap]);
    tap.onActivate();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('is a button of its own everywhere else', () => {
    show(joined([myRow()]));
    expect(phone.taps).toEqual([]);
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('the picture', () => {
  it('is masked in replays, never kept on the disk, and never that of the row before it', () => {
    show(joined([myRow({ id: 'send' })]));
    const poster = screen.getByTestId('poster');
    expect(poster.parentElement?.dataset.testid).toBe('masked');
    expect(poster.dataset).toMatchObject({ cache: 'memory', key: 'send' });
    expect(icons()).toEqual(['play.fill']);
  });

  it('counts a pile instead, and decodes only the saved attempt in front', () => {
    show(joined([], [saved('a', { recordedAt: 3 }), saved('b', { recordedAt: 2 }), saved('c', { recordedAt: 1 })]));
    expect(screen.getAllByTestId('still').map(({ textContent }) => textContent)).toEqual(['a']);
    expect([icons(), screen.getByText('3').textContent]).toEqual([['lock'], '3']);
  });

  it('has no lock once one of them is posted', () => {
    show(joined([myRow()], [saved('a')]));
    expect([icons(), screen.getByText('2').textContent]).toEqual([[], '2']);
  });

  it('shows how far an upload is, a lock on a private one, and a warning on one that is not up', () => {
    show(joined([], [], [post({ percent: 43 })]));
    expect(screen.getByTestId('ring').textContent).toBe('43');
    cleanup();
    show(joined([myRow({ state: 'PROCESSING' })]));
    expect(screen.getByTestId('ring').textContent).toBe('null');
    cleanup();
    show(joined([], [saved('a')]));
    expect(icons()).toEqual(['lock']);
    cleanup();
    for (const changes of [{ state: 'FAILED' }, { removedReason: 'CHECKING' }] as const) {
      show(joined([myRow(changes)]));
      expect(icons()).toEqual(['warning']);
      cleanup();
    }
  });

  it('is an empty tile that still opens when there is no picture', () => {
    phone.archive = null;
    show(joined([], [saved('a')]));
    expect(screen.queryByTestId('still')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe('what a screen reader says', () => {
  it('is how many, how many of them are private, and what the tap does', () => {
    expect(said(joined([myRow()]))).toBe('Play video, 1 video');
    expect(said(joined([], [saved('a')]))).toBe('Play video, 1 private video');
    expect(said(joined([], [saved('a'), saved('b')]))).toBe('Show videos, 2 private videos');
    expect(said(joined([myRow()], [saved('a'), saved('b')]))).toBe('Show videos, 3 videos, 2 private');
    expect(said(joined([], [], [post({ percent: 43 })]))).toBe('Play video, 1 video, Posting yours.');
  });

  it('labels a restricted log separately from the public video', () => {
    expect(said(joined([myRow()], [], [], 'only_me'))).toBe('Play video, 1 video, Only you see the log');
    expect(said(joined([myRow()], [], [], 'followers'))).toBe('Play video, 1 video, Only your followers see the log');
    expect(said(joined([myRow()], [], [], 'public'))).toBe('Play video, 1 video');
    // It is posted, so it keeps the play mark: the lock is for what only this climber has.
    show(joined([myRow()], [], [], 'only_me'));
    expect(icons()).toEqual(['play.fill']);
  });

  it('promises to play the only one, also when Your videos has another', () => {
    const videos = joined([myRow()], [saved('a', { postId: 'elsewhere' })]);
    expect(said(videos)).toBe('Play video, 1 video');
    show(videos);
    expect(icons()).toEqual(['play.fill']);
  });
});
