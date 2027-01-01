// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queue, kept } = vi.hoisted(() => ({
  queue: { views: [] as PostView[], listeners: new Set<() => void>() },
  kept: { goesOn: false },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: {
    subscribe: (listener: () => void) => {
      queue.listeners.add(listener);
      return () => queue.listeners.delete(listener);
    },
  },
  postViews: {
    all: () => queue.views,
    onClimb: (boardName: string, climbUuid: string) =>
      queue.views.filter(({ climb }) => climb.boardName === boardName && climb.uuid === climbUuid),
  },
}));
vi.mock('../../../lib/video-post/cut-goes-on', () => ({ useCutGoesOnAway: () => kept.goesOn }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../InsetGroupedCell', () => ({ InsetGroupedCell: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../board-discovery/OfflineDownloadProgressBar', () => ({
  OfflineDownloadProgressBar: ({ fraction }: { fraction: number | null }) => <progress title={String(fraction)} />,
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
type ArtRowProps = { title: string; subtitle: ReactNode; accessibilityLabel: string; onPress?: () => void };
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, subtitle, accessibilityLabel, onPress }: ArtRowProps) => (
    <button aria-label={accessibilityLabel} disabled={!onPress} onClick={onPress}>
      {title}
      {subtitle}
    </button>
  ),
}));

import { post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import type { PostingNow } from '../../../lib/video-post/posting-now';
import { PostingRow, PostingRowView } from '../PostingRow';
import de from '../../../../../shared/i18n/locales/de/video.json';
import en from '../../../../../shared/i18n/locales/en-US/video.json';
import es from '../../../../../shared/i18n/locales/es/video.json';
import fr from '../../../../../shared/i18n/locales/fr/video.json';
import it_ from '../../../../../shared/i18n/locales/it/video.json';
import zh from '../../../../../shared/i18n/locales/zh-CN/video.json';

const LOCALES = { de, en, es, fr, it: it_, zh };

const ONE: PostingNow = {
  line: 'posting',
  number: 1,
  total: 1,
  onTheirWay: 1,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: 43,
};
const queueHas = (stages: Record<string, [PostStatus, number?]>) =>
  act(() => {
    queue.views = Object.entries(stages).map(([id, [status, percent = 0]]) => post({ id, status, percent }));
    queue.listeners.forEach((tell) => tell());
  });
const row = () => screen.queryByRole('button');

beforeEach(() => {
  queue.views = [];
  kept.goesOn = false;
});
afterEach(cleanup);

describe('the row of what they are posting', () => {
  // Always a title, one line and a track, or the list under the row would move each time.
  it.each<[string, Partial<PostingNow>, [string, string], string, string]>([
    ['one goes up', {}, ['Posting your video', '43%'], 'Posting your video', '0.43'],
    ['the second of three', { number: 2, total: 3, percent: 51 }, ['Posting 2 of 3', '51%'], 'Posting 2 of 3', '0.51'],
    ['nothing went up yet', { percent: null }, ['Posting your video', '0%'], 'Posting your video', 'null'],
    [
      'one is made ready',
      { line: 'getting', preparing: 1, percent: null },
      ['Getting your video ready', 'Keep Boardsesh open.'],
      'Getting your video ready, Keep Boardsesh open until it starts posting.',
      'null',
    ],
    [
      'the second of five is made ready and one failed',
      { line: 'getting', number: 2, total: 5, preparing: 4, failed: 1 },
      ['Getting 2 of 5 ready', 'Keep Boardsesh open.'],
      'Getting 2 of 5 ready, Keep Boardsesh open until they start posting., 1 didn’t go up',
      '0.43',
    ],
    [
      'a question',
      { line: 'asks', percent: null },
      ['Use mobile data?', '1 video'],
      'Use mobile data?, 1 video',
      'null',
    ],
    [
      'no Wi-Fi',
      { line: 'wifi', onTheirWay: 2 },
      ['Waiting for Wi‑Fi', '2 videos'],
      'Waiting for Wi‑Fi, 2 videos',
      '0.43',
    ],
    ['no signal', { line: 'signal' }, ['Waiting for signal', '1 video'], 'Waiting for signal, 1 video', '0.43'],
    [
      'a failed one',
      { line: 'failed', onTheirWay: 0, failed: 1, percent: null },
      ['1 didn’t go up', 'Tap to see why.'],
      '1 didn’t go up',
      'undefined',
    ],
    [
      'one goes up and two failed',
      { failed: 2 },
      ['Posting your video', '2 didn’t go up'],
      'Posting your video, 2 didn’t go up',
      '0.43',
    ],
  ])('%s', (_what, changes, words, spoken, bar) => {
    render(<PostingRowView posting={{ ...ONE, ...changes }} onOpen={() => {}} />);
    expect([row()?.textContent, row()?.getAttribute('aria-label')]).toEqual([words.join(''), spoken]);
    expect(screen.getByRole('progressbar').title).toBe(bar);
  });

  it('doesn’t ask them to keep Boardsesh open while the system keeps it running for the cut', () => {
    kept.goesOn = true;
    render(
      <PostingRowView posting={{ ...ONE, line: 'getting', number: 2, total: 5, preparing: 4 }} onOpen={() => {}} />,
    );
    expect([row()?.textContent, row()?.getAttribute('aria-label')]).toEqual([
      'Getting 2 of 5 ready1 video',
      'Getting 2 of 5 ready, 1 video',
    ]);
  });

  // About 254 points beside the icon on a phone that is 393 wide, at about 7.5 a letter.
  it('keeps its line short in every language', () => {
    const lines = Object.values(LOCALES).flatMap(({ postingNow: words }) => [
      words.keepOpenShort,
      words.seeWhy,
      words.failed_one,
      words.failed_other,
    ]);
    expect(lines.filter((line) => line.replace('{{count}}', '10').length > 34)).toEqual([]);
  });

  it('keeps other climbs out of a single climb’s posting status', () => {
    const project = { boardName: 'kilter', climbUuid: 'climb-1' };
    const failed = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true } as const;
    const { climb } = post();
    queue.views = [
      post({ id: 'other', climb: { ...climb, uuid: 'other' }, status: failed }),
      post({ id: 'elsewhere', climb: { ...climb, boardName: 'tension' }, status: failed }),
    ];
    const { rerender } = render(<PostingRow project={project} onOpen={null} />);
    expect(row()).toBeNull();
    act(() => {
      queue.views = [...queue.views, post()];
      queue.listeners.forEach((tell) => tell());
    });
    expect(row()?.textContent).toBe('Posting your video43%');
    rerender(<PostingRow onOpen={null} />);
    expect(row()?.textContent).toBe('Posting your video2 didn’t go up');
  });

  it('counts by itself, without drawing the list around it again', () => {
    const drawn = vi.fn();
    const onOpen = vi.fn();
    function List() {
      drawn();
      return <PostingRow onOpen={onOpen} />;
    }
    render(<List />);
    expect(row()).toBeNull();
    queueHas({ a: [UPLOADING, 10] });
    const bar = () => screen.getByRole('progressbar').title;
    expect(bar()).toBe('0.1');
    queueHas({ a: [UPLOADING, 11] });
    queueHas({ a: [UPLOADING, 12] });
    expect(bar()).toBe('0.12');
    expect(drawn).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('goes when all are up or the failed ones are removed, and can’t be opened while they select', () => {
    render(<PostingRow onOpen={null} />);
    queueHas({ a: [UPLOADING], b: [{ kind: 'failed', reason: 'expired', canTryAgain: true }] });
    expect(row()?.hasAttribute('disabled')).toBe(true);
    queueHas({ a: [{ kind: 'live' }], b: [{ kind: 'failed', reason: 'expired', canTryAgain: true }] });
    expect(row()?.textContent).toBe('1 didn’t go upTap to see why.');
    queueHas({ a: [{ kind: 'live' }] });
    expect(row()).toBeNull();
  });
});
