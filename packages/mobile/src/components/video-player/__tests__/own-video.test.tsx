// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-video', async () => ({
  ...(await import('../../video-compare/__tests__/fake-video')).expoVideo,
  VideoView: ({ onFirstFrameRender }: { onFirstFrameRender?: () => void }) => (
    <i data-testid="frames" onScroll={onFirstFrameRender} />
  ),
}));
vi.mock('expo-image', () => ({ Image: () => <img alt="" data-testid="still" /> }));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('expo-router', () => ({ router: { push: () => {} }, useIsFocused: () => app.focused }));
vi.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => void app.shared.push(uri) }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('@tanstack/react-query', () => {
  const client = { invalidateQueries: async () => {} };
  return { useQueryClient: () => client };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../hooks/use-short-share-link', () => ({
  useShortShareLink: () => async (link: unknown) => void app.shared.push(link),
}));
vi.mock('../../../lib/auth-store', async () => (await import('./fake-app')).modules.authStore);
vi.mock('../../../lib/climb-share-link', () => ({
  climbShareLink: (climb: Climb, board: { angle: number }) => ({
    isPublic: !climb.is_draft,
    url: `https://www/${climb.uuid}/${board.angle}`,
  }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/climb-video-requests', async () => (await import('./fake-app')).modules.requests);
vi.mock('../../../lib/video-post/use-video-posts', async () => (await import('./fake-app')).modules.posts);
vi.mock('../../../providers/dialog-provider', async () => (await import('./fake-app')).modules.dialogs);
vi.mock('../../../providers/party-profile-provider', async () => (await import('./fake-app')).modules.me);
vi.mock('../../climb-videos/use-get-video', async () => (await import('./fake-app')).modules.getVideo);
vi.mock('../../climb-videos/use-hosted-on-climb', async () => (await import('./fake-app')).modules.hosted);
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => app.still }));
vi.mock('../../create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: () => async () => ({ status: app.dismissed }),
}));
vi.mock('../../video-compare/CompareScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);
vi.mock('../../video-post/video-post-target', () => ({
  videoPostTarget: ({ uuid, difficulty }: Climb) => `${uuid} at ${difficulty}, from the climb`,
  targetWithoutClimb: ({ uuid }: { uuid: string }) => `${uuid}, from a profile`,
}));
vi.mock('../../Avatar', () => ({
  Avatar: ({ name, uri }: { name: string | null; uri: string | null }) => (
    <i data-testid="face" title={`${name} ${uri}`} />
  ),
}));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../ShareReelStep', () => ({
  ShareReelStep: (source: Record<string, unknown> & { onBack: () => void; onOpened: () => void }) => {
    app.reel = source;
    return (
      <>
        <button onClick={source.onOpened}>Instagram opens</button>
        <button onClick={source.onBack}>Back</button>
      </>
    );
  },
}));
vi.mock('../use-video-trust', async () => (await import('./fake-app')).modules.trust);
vi.mock('../use-compare-video', () => ({
  useCompareVideo: () => ({ start: app.compare, isGetting: false, cancel: () => {} }),
}));

import { defaultEdit } from '@boardsesh/video-edit';
import { myRow, post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { takenDown } from '../../../dev/fixtures/videos';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const FILE = 'video-1.mp4';
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const closed = vi.fn();
const settled = () => act(async () => {});
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const buttons = () =>
  screen.getAllByRole('button').flatMap((each) => (each.getAttribute('aria-label') ?? each.textContent) || []);
const text = () => document.body.textContent ?? '';
const player = <VideoScreen id="video-1" onClose={closed} />;

async function open(video: ShownVideo, from: object = { climb, board }) {
  openVideo({ video, ...from });
  const view = render(player);
  await settled();
  return { ...view, again: () => view.rerender(<VideoScreen id="video-1" onClose={closed} />) };
}
/** One of theirs that this phone has in its queue. */
async function openPost(status: PostStatus, changes: Partial<PostView> = {}) {
  app.posts = [post({ status, ...changes })];
  return open(shownPost(app.posts[0]));
}
/** The file loads, and shows the frame it was told to go to. */
async function loads() {
  becomes(FILE, 'readyToPlay', 20);
  await settled();
  reports(FILE, newest(FILE).currentTime);
}
const becomesNow = (status: PostStatus) => {
  app.posts = [post({ status })];
};
const live = () => shownRow(myRow());

beforeEach(() => {
  resetApp();
  resetNative();
  goneVideos.clear();
  players.length = 0;
  closed.mockClear();
  app.links = async () => ({ hlsUrl: 'https://videos/one.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('their own video, before it is live', () => {
  it('plays from this phone, the part they kept, without asking for links', async () => {
    await openPost(UPLOADING, { edit: { ...defaultEdit(20_000), trim: { startMs: 4_000, endMs: 10_000 } } });
    await loads();
    expect(newest(FILE)).toMatchObject({ playing: true, currentTime: 4 });
    expect(screen.getByTestId('scrubber').textContent).toContain('0 of 6');
    expect(app.linksAsked).toBe(0);
  });

  it('shows their own face beside "You", before and after the server knows the video', async () => {
    const face = () => screen.getByTestId('face').title;
    await openPost(UPLOADING);
    expect(text()).toContain('You');
    expect(face()).toBe('Robin robin.jpg');
    cleanup();
    app.posts = [];
    const row = myRow();
    await open(shownRow({ ...row, climber: { ...row.climber, displayName: 'Robin B', avatarUrl: null } }));
    expect(face()).toBe('Robin B robin.jpg');
  });

  it('has no sound to turn on when it is posted without', async () => {
    await openPost(UPLOADING, { edit: { ...defaultEdit(20_000), muted: true } });
    expect(buttons()).not.toContain('Turn sound on');
    cleanup();
    await openPost(UPLOADING, { edit: { ...defaultEdit(20_000), muted: false } });
    expect(buttons()).toContain('Turn sound on');
  });

  it('says how it is doing, and tells a screen reader only what changed', async () => {
    const { again } = await openPost(UPLOADING);
    expect(text()).toContain('Uploading, 43%. You can close this.');
    app.posts = [post({ percent: 60 })];
    again();
    expect(text()).toContain('Uploading, 60%');
    expect(native.said).toEqual([]);
    becomesNow({ kind: 'almost-live' });
    again();
    expect(native.said).toEqual(['Getting it ready.']);
  });

  it('keeps playing where it was when it goes live', async () => {
    const { again } = await openPost({ kind: 'almost-live' });
    await loads();
    reports(FILE, 5);
    const made = players.length;
    becomesNow({ kind: 'live' });
    again();
    await settled();
    expect([players.length, newest(FILE).playing, app.linksAsked]).toEqual([made, true, 0]);
    expect(buttons()).toContain('Save video');
    expect(text()).not.toContain('Getting it ready');
  });

  it('streams when the file on this phone does not play any more and it is live', async () => {
    await openPost({ kind: 'live' });
    expect(app.linksAsked).toBe(1);
    cleanup();
    const { again } = await openPost({ kind: 'almost-live' });
    becomesNow({ kind: 'live' });
    again();
    becomes(FILE, 'error');
    await settled();
    expect(app.linksAsked).toBe(2);
  });

  it('can be sent again from here, and is followed under its new name', async () => {
    const { again } = await openPost({ kind: 'failed', reason: 'expired', canTryAgain: true });
    expect(text()).toContain('The upload took too long.');
    app.posts = [post({ id: 'video-2', percent: 3 })];
    await press('Try again');
    expect(app.done).toEqual(['again video-1']);
    again();
    expect(text()).toContain('Uploading, 3%');
  });

  it('can go over mobile data from here', async () => {
    await openPost({ kind: 'mobile-data-question' }, { bytes: 184_000_000 });
    expect(text()).toContain('Use 184 MB of mobile data?');
    await press('Post now');
    expect(app.done).toEqual(['mobile data for video-1']);
  });

  it('is only words when another phone has the file, until the climb knows more', async () => {
    const { again } = await open(shownRow(myRow({ state: 'UPLOADING' })));
    expect(text()).toContain('Yours is on its way.');
    expect(screen.queryByTestId('scrubber')).toBeNull();
    expect(app.askedForRows.at(-1)).toBe(true);
    app.rows = [myRow()];
    again();
    await settled();
    expect(app.linksAsked).toBe(1);
  });

  it('that was taken down says so, and is only theirs to watch, keep or delete', async () => {
    await open({ ...shownRow(myRow()), stage: takenDown('DID_NOT_AGREE') });
    expect(text()).toContain('This video was taken down.');
    expect(app.linksAsked).toBe(1);
    // Not to share: somebody in it may not want it seen.
    expect(buttons().slice(0, 4)).toEqual(['Close', 'Save video', 'Delete', 'See why']);
    // Read with the screen, not once more by the stage.
    expect(native.said).toEqual([]);
    await press('See why');
    expect(app.done).toEqual(['see why']);
  });

  it('that they deleted on another phone says just that, and leaves without a question', async () => {
    const { again } = await openPost({ kind: 'almost-live' });
    becomesNow({ kind: 'failed', reason: 'removed', canTryAgain: false });
    again();
    expect(text()).toContain('This video was deleted.');
    expect(text()).not.toContain('taken down');
    expect(native.said).toEqual(['This video was deleted.']);
    await press('Remove this video');
    expect([app.asked, app.done]).toEqual([[], ['discard video-1']]);
  });
});

describe('taking a video back', () => {
  it('asks first, in the words of what will happen', async () => {
    await open(live());
    await press('Delete');
    expect(app.asked).toEqual([
      expect.objectContaining({
        title: 'Delete this video?',
        message: 'It comes off Floats Your Boat for everyone. Your reel and your original stay.',
        confirmLabel: 'Delete',
      }),
    ]);
    expect([app.deleted, closed.mock.calls.length]).toEqual([[], 0]);
  });

  it('deletes it, takes it off every list on this phone and closes', async () => {
    app.answers = [true];
    await open(live());
    await press('Delete');
    expect([app.deleted, app.done, closed.mock.calls.length]).toEqual([['video-1'], ['discard video-1'], 1]);
    expect(goneVideos.get().has('video-1')).toBe(true);
  });

  it('asks again when it did not work, and leaves it where it is', async () => {
    app.answers = [true, false];
    app.remove = async () => {
      throw new Error('offline');
    };
    await open(live());
    await press('Delete');
    expect(app.asked.map(({ title }) => title)).toEqual(['Delete this video?', 'That didn’t delete. Try again.']);
    expect([goneVideos.get().size, closed.mock.calls.length]).toEqual([0, 0]);
  });

  it('leaves the ones on their way to the queue, which tells the server', async () => {
    app.answers = [true];
    await openPost(UPLOADING);
    await press('Stop posting');
    expect(app.asked[0]).toMatchObject({
      title: 'Stop posting?',
      message: 'It won’t go on Floats Your Boat. The one in your photos stays.',
    });
    expect([app.done, app.deleted, closed.mock.calls.length]).toEqual([['discard video-1'], [], 1]);
  });

  it('takes one down that went live while they were answering', async () => {
    let answer = (_isSure: boolean) => {};
    const { again } = await openPost({ kind: 'almost-live' });
    app.answers = [new Promise<boolean>((resolve) => (answer = resolve)) as unknown as boolean];
    fireEvent.click(screen.getByRole('button', { name: 'Stop posting' }));
    becomesNow({ kind: 'live' });
    again();
    await act(async () => answer(true));
    expect(app.deleted).toEqual(['video-1']);
  });

  it('removes one that never posted without a question', async () => {
    await openPost({ kind: 'failed', reason: 'unreadable', canTryAgain: false });
    await press('Remove this video');
    expect([app.asked, app.done]).toEqual([[], ['discard video-1']]);
  });

  it('does nothing for an account that signed out meanwhile', async () => {
    let answer = (_isSure: boolean) => {};
    await open(live());
    app.answers = [new Promise<boolean>((resolve) => (answer = resolve)) as unknown as boolean];
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    app.account = 2;
    await act(async () => answer(true));
    expect(app.deleted).toEqual([]);
  });
});

describe('sharing their own video', () => {
  const released = vi.fn();
  const download = { uri: 'cache/one.mp4', bytes: 9, release: released };
  beforeEach(() => released.mockClear());

  it('gives Instagram the file on this phone with its own edit, and stops playing for that long', async () => {
    const edit = { ...defaultEdit(20_000), trim: { startMs: 4_000, endMs: 10_000 }, coverAtMs: 5_000 };
    await openPost(UPLOADING, { edit, isCut: true });
    await loads();
    await press('Share to Reels');
    expect(app.reel).toMatchObject({
      kept: { uri: 'file:///kept/video-1.mp4', edit, isCut: true },
      edit,
      clipMs: 20_000,
      target: 'climb-1 at 6a/V3, from the climb',
    });
    expect(players.some(({ heard }) => heard)).toBe(false);
    await press('Back');
    expect(newest(FILE).playing).toBe(false);
    expect(app.gets).toEqual([]);
  });

  it('downloads one that is only on the server, and clears the download up after', async () => {
    await open(live(), {});
    await press('Share to Reels');
    await act(() => app.gets[0].use(download));
    expect(app.reel).toMatchObject({ pickedUri: 'cache/one.mp4', kept: null, target: 'climb-1, from a profile' });
    await press('Back');
    expect(released.mock.calls).toEqual([[false]]);
    await press('Share to Reels');
    await act(() => app.gets[1].use(download));
    await press('Instagram opens');
    await press('Back');
    // Instagram may still be reading it.
    expect(released.mock.calls.at(-1)).toEqual([true]);
  });

  it('saves through the share sheet', async () => {
    await open(live());
    await press('Save video');
    await act(() => app.gets[0].use(download));
    expect([app.shared, released.mock.calls]).toEqual([['cache/one.mp4'], [[true]]]);
  });

  it('can be stopped while it downloads', async () => {
    app.isGetting = true;
    await open(live());
    expect(text()).toContain('Getting the video');
    expect(players.some(({ heard }) => heard)).toBe(false);
    await press('Cancel');
    expect(app.done).toEqual(['stop the download']);
  });
});
