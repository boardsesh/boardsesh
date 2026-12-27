// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';

const { phone, askOwnPost } = vi.hoisted(() => ({
  askOwnPost: vi.fn(async (_id: string) => null),
  phone: {
    rows: [] as ClimbVideo[],
    saved: null as ReadonlySet<string> | null,
    canWatch: true,
    isKnown: true,
    sending: '',
  },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../lib/attempts/log-clips', () => ({
  logClips: { subscribe: () => () => {}, postIds: () => phone.saved },
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: (id: string) => (id === phone.sending ? { status: { kind: 'uploading' } } : null) },
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost }));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({
  useHostedOnClimb: () => ({ rows: phone.rows, canWatch: phone.canWatch, isKnown: phone.isKnown }),
}));
vi.mock('../../climb-videos/LogVideoPicture', () => ({ PosterCard: () => null }));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} />
  ),
}));

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { Attempt } from '../../../lib/attempts/types';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { EVERYTHING, type LibraryFilter } from '../library-filter';
import { PostedElsewhereRow } from '../PostedElsewhereRow';
import { usePostedElsewhere } from '../use-posted-elsewhere';

const { id: _id, ...project } = saved('any', { tickUuid: 'log-1' });
const NONE: readonly Attempt[] = [];
const onOpen = vi.fn();
type ListProps = { filter?: Partial<LibraryFilter>; clips?: readonly Attempt[]; isEverything?: boolean };
function List({ filter, clips = NONE, isEverything = false }: ListProps) {
  const posted = usePostedElsewhere(isEverything ? null : project, { ...EVERYTHING, ...filter }, clips);
  return posted.shown.map((one) => <PostedElsewhereRow key={one.video.id} posted={one} onOpen={onOpen} />);
}
const show = (filter: Partial<LibraryFilter> = {}, clips: readonly Attempt[] = []) =>
  render(<List filter={filter} clips={clips} />);
const rows = () => screen.queryAllByRole('button');

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { canWatch: true, isKnown: true, sending: '' });
  phone.saved = new Set();
  phone.rows = [myRow({ id: 'here' }), myRow({ id: 'away', logUuid: 'log-1' }), row({ id: 'kims' })];
});
afterEach(() => {
  cleanup();
  goneVideos.clear();
  postFates.renamed([...postFates.names().keys()]);
  postFates.clear();
});

describe('posted videos in Your videos', () => {
  it('are the ones this phone has no copy of, and never those of somebody else', () => {
    phone.saved = new Set(['here']);
    show();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].getAttribute('aria-label')).toMatch(/^Watch Posted · 40°, .* 2026.* · 0:12$/);
  });

  it('leave out one that went up again, whose copy on this phone does not know its new name yet', async () => {
    phone.saved = new Set(['before']);
    postFates.sentAgain('alex', new Map([['before', 'here']]));
    show({}, [saved('a', { postId: 'before' })]);
    expect(rows()).toHaveLength(1);
    await act(async () => {});
    expect(askOwnPost).not.toHaveBeenCalled();
  });

  it('wait for the library, so none shows up twice for a moment', () => {
    phone.saved = null;
    show();
    expect(rows()).toHaveLength(0);
  });

  it('follow the filters, as far as anybody knows about them', () => {
    show({ isThisLog: true });
    expect(rows()).toHaveLength(1);
    cleanup();
    show({ angle: 25 });
    expect(rows()).toHaveLength(0);
    cleanup();
    show({ show: 'sends' });
    expect(rows()).toHaveLength(0);
  });

  it('hand over the one that was tapped', () => {
    show();
    fireEvent.click(rows()[1]);
    expect(onOpen).toHaveBeenCalledWith({
      video: expect.objectContaining({ id: 'away' }),
      row: expect.objectContaining({ logUuid: 'log-1' }),
    });
  });

  it('are only on the page of one climb, and nobody is asked about them elsewhere', async () => {
    render(<List isEverything clips={[saved('b', { postId: 'missing' })]} />);
    await act(async () => {});
    expect(rows()).toHaveLength(0);
    expect(askOwnPost).not.toHaveBeenCalled();
  });

  it('are gone as soon as they are deleted', () => {
    goneVideos.hide(['here', 'away']);
    show();
    expect(rows()).toHaveLength(0);
  });

  it('ask what became of a post that is not among the videos of the climb', async () => {
    const clips = [saved('a', { postId: 'here' }), saved('b', { postId: 'missing' }), saved('c')];
    postFates.sentHere(['missing']);
    phone.isKnown = false;
    const { rerender } = show({}, clips);
    expect(askOwnPost).not.toHaveBeenCalled();
    phone.isKnown = true;
    rerender(<List filter={{ isThisLog: true }} clips={clips} />);
    await act(async () => {});
    expect(askOwnPost.mock.calls).toEqual([['missing']]);
    expect(postFates.get('missing')?.kind).toBe('gone');
  });

  it('ask nothing about one that this phone is still sending: the server may not know it yet', async () => {
    phone.sending = 'missing';
    show({}, [saved('b', { postId: 'missing' })]);
    await act(async () => {});
    expect(askOwnPost).not.toHaveBeenCalled();
    expect(postFates.get('missing')).toBeUndefined();
  });
});
