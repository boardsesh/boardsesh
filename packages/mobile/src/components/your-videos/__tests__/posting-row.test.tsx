// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queue } = vi.hoisted(() => ({ queue: { views: [] as unknown[], listeners: new Set<() => void>() } }));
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
  postViews: { all: () => queue.views },
}));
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
import type { PostingNow } from '../../../lib/video-post/posting-now';
import { PostingRow, PostingRowView } from '../PostingRow';

const ONE: PostingNow = { line: 'posting', number: 1, total: 1, onTheirWay: 1, failed: 0, preparing: 0, percent: 43 };
const queueHas = (stages: Record<string, [PostStatus, number?]>) =>
  act(() => {
    queue.views = Object.entries(stages).map(([id, [status, percent = 0]]) => post({ id, status, percent }));
    queue.listeners.forEach((tell) => tell());
  });
const row = () => screen.queryByRole('button');

beforeEach(() => {
  queue.views = [];
});
afterEach(cleanup);

describe('the row of what they are posting', () => {
  it.each<[string, Partial<PostingNow>, string, string, string | null]>([
    ['one goes up', {}, 'Posting your video', 'Posting your video', '0.43'],
    ['the second of three', { number: 2, total: 3, percent: 51 }, 'Posting 2 of 3', 'Posting 2 of 3', '0.51'],
    [
      'one is made ready',
      { line: 'getting', preparing: 1, percent: null },
      'Getting your video readyKeep Boardsesh open until it’s uploading.',
      'Getting your video ready, Keep Boardsesh open until it’s uploading.',
      'null',
    ],
    [
      'the second of five is made ready',
      { line: 'getting', number: 2, total: 5, preparing: 4 },
      'Getting 2 of 5 readyKeep Boardsesh open until they’re uploading.',
      'Getting 2 of 5 ready, Keep Boardsesh open until they’re uploading.',
      '0.43',
    ],
    ['a question', { line: 'asks', percent: null }, 'Use mobile data?1 video', 'Use mobile data?, 1 video', 'null'],
    ['no Wi-Fi', { line: 'wifi', onTheirWay: 2 }, 'Waiting for Wi-Fi2 videos', 'Waiting for Wi-Fi, 2 videos', '0.43'],
    ['no signal', { line: 'signal' }, 'Waiting for signal1 video', 'Waiting for signal, 1 video', '0.43'],
    ['a failed one', { line: 'failed', onTheirWay: 0, failed: 1 }, '1 didn’t go up', '1 didn’t go up', null],
    [
      'one goes up and two failed',
      { failed: 2 },
      'Posting your video2 didn’t go up',
      'Posting your video, 2 didn’t go up',
      '0.43',
    ],
  ])('%s', (_what, changes, words, spoken, bar) => {
    render(<PostingRowView posting={{ ...ONE, ...changes }} onOpen={() => {}} />);
    expect([row()?.textContent, row()?.getAttribute('aria-label')]).toEqual([words, spoken]);
    expect(screen.queryByRole('progressbar')?.getAttribute('title') ?? null).toBe(bar);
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
    expect(row()?.textContent).toBe('1 didn’t go up');
    queueHas({ a: [{ kind: 'live' }] });
    expect(row()).toBeNull();
  });
});
