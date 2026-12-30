// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import type { VideoDraft } from '../open-post-video';

const phone = vi.hoisted(() => ({
  canPost: true,
  canCrop: false,
  current: true,
  download: vi.fn(),
  holdBriefly: vi.fn(),
  letGo: vi.fn(),
  update: vi.fn(),
  userVideos: vi.fn(),
  review: vi.fn<(draft: VideoDraft) => void>(),
  player: vi.fn(),
  confirm: vi.fn(),
  openVideo: vi.fn(),
  latest: vi.fn(),
  isSame: vi.fn(),
  queued: [] as unknown[],
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../attempts/FromCloud', () => ({
  FromCloud: ({ fraction, stop }: { fraction: number; stop: () => void }) => (
    <button onClick={stop}>iCloud {fraction}</button>
  ),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../attempts/use-may-fetch', () => {
  const mayFetch = async () => true;
  return { useMayFetch: () => mayFetch };
});
vi.mock('../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../../lib/attempts/use-archive', () => ({
  currentArchive: () => null,
  useArchive: () => ({
    owner: 'alex',
    current: () => phone.current,
    download: phone.download,
    films: { holdBriefly: phone.holdBriefly, hold: () => phone.letGo },
    edit: phone.update,
    catalog: { find: async () => ({ payload: JSON.stringify(attempt) }) },
    openVideo: phone.openVideo,
    links: { latest: phone.latest, isSame: phone.isSame },
    change: async (ids: string[], work: (id: string) => Promise<void>) => {
      await Promise.all(ids.map(work));
    },
  }),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => true,
  isVideoEditAvailable: () => phone.canCrop,
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({ userVideos: phone.userVideos }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => phone.queued }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ rulesAccepted: true }) }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.canPost, canWatch: true }),
}));
vi.mock('../open-post-video', () => ({ openPostVideo: phone.review }));

import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useArchive } from '../../../lib/attempts/use-archive';
import { FromCloud } from '../../attempts/FromCloud';
import { useReviewSend } from '../use-review-send';

const openPosted = (video: unknown) => void phone.player({ video });
/** As the player shows it: a button, or how far iCloud is, and what went wrong. */
function PostButton({ attempt }: { attempt: Attempt }) {
  const archive = useArchive() as Archive;
  const { review, cloud, error, sheet } = useReviewSend(archive, attempt, openPosted);
  return (
    <>
      {review && !cloud ? <button onClick={review}>post</button> : null}
      {cloud ? <FromCloud {...cloud} /> : null}
      {error?.words}
      {sheet}
    </>
  );
}

const attempt: Attempt = {
  id: '1',
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: 'session',
  outcome: 'send',
  recordedAt: 1600000000000,
  attemptNumber: 1,
  durationMs: 30000,
  startMs: 3000,
  endMs: 24000,
  coverMs: 8000,
  bytes: 15000000,
  width: 720,
  height: 1280,
  postId: null,
  local: true,
  cloud: false,
};
const press = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button'));
  });
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { canPost: true, canCrop: false, current: true, queued: [] });
  phone.userVideos.mockResolvedValue([]);
  phone.download.mockResolvedValue('private.mp4');
  phone.update.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('sharing a library send', () => {
  it('is only there for somebody who can post, and never starts a request by itself', () => {
    phone.canPost = false;
    const view = render(<PostButton attempt={attempt} />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.canPost = true;
    view.rerender(<PostButton attempt={attempt} />);
    expect(screen.getByRole('button')).toBeTruthy();
    expect(phone.userVideos).not.toHaveBeenCalled();
    expect(phone.download).not.toHaveBeenCalled();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('opens a muted review with the saved trim and sets the post reference only after Post', async () => {
    render(<PostButton attempt={attempt} />);
    await press();
    expect(phone.userVideos).toHaveBeenCalledWith('alex', 100, 0);
    const [draft] = phone.review.mock.calls[0];
    expect(draft.archive).toMatchObject({
      owner: 'alex',
      edit: { trim: { startMs: 3000, endMs: 24000 }, muted: true, coverAtMs: null },
    });
    expect(draft.target.climb).toEqual({
      boardName: 'kilter',
      uuid: 'climb',
      name: 'The ridge',
      angle: 40,
      isMirror: false,
    });
    // Something filmed here stays a file until this is called.
    expect(draft.archive?.hold?.()).toBe(phone.letGo);
    expect(phone.update).not.toHaveBeenCalled();
    draft.archive?.onQueued('post', null);
    await vi.waitFor(() => expect(phone.update).toHaveBeenCalledWith(attempt.id, { postId: 'post' }));
  });

  it('hands over the log it is filed under and when it was filmed, and is filed under the one it went on', async () => {
    render(<PostButton attempt={{ ...attempt, tickUuid: 'log-1' }} />);
    await press();
    const [draft] = phone.review.mock.calls[0];
    expect([draft.target.logUuids, draft.filmedMs]).toEqual([['log-1'], attempt.recordedAt]);
    draft.archive?.onQueued('post', { uuid: 'log-1', angle: 40, isMirror: false });
    await vi.waitFor(() => expect(phone.update).toHaveBeenLastCalledWith(attempt.id, { postId: 'post' }));
    draft.archive?.onQueued('post', { uuid: 'log-2', angle: 45, isMirror: true });
    await vi.waitFor(() =>
      expect(phone.update).toHaveBeenLastCalledWith(attempt.id, {
        postId: 'post',
        tickUuid: 'log-2',
        sessionId: null,
        angle: 45,
        isMirror: true,
      }),
    );
  });

  it('opens the posted video to manage it and never replaces it in the background', async () => {
    phone.userVideos
      .mockResolvedValueOnce(Array.from({ length: 100 }, () => ({ climbUuid: 'another' })))
      .mockResolvedValueOnce([{ id: 'old', state: 'READY', isMine: true, boardName: 'kilter', climbUuid: 'climb' }]);
    phone.confirm.mockResolvedValue(true);
    render(<PostButton attempt={attempt} />);
    await press();
    expect(phone.player).toHaveBeenCalledWith({ video: expect.objectContaining({ id: 'old' }) });
    expect(phone.download).not.toHaveBeenCalled();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it.each(['queued', 'uploading', 'almost-live'])('never posts what a batch sent up already: %s', async (kind) => {
    const climb = { boardName: 'kilter', uuid: 'climb', name: 'The ridge', angle: 40, isMirror: false };
    phone.queued = [{ id: 'from-batch', climb, edit: defaultEdit(30_000), clipMs: 30_000, status: { kind } }];
    phone.confirm.mockResolvedValue(false);
    render(<PostButton attempt={attempt} />);
    await press();
    expect(phone.confirm).toHaveBeenCalledOnce();
    expect([phone.download, phone.review].map(({ mock }) => mock.calls)).toEqual([[], []]);
  });

  it('ignores a personal-cloud response after sign-out', async () => {
    phone.download.mockImplementationOnce(async () => {
      phone.current = false;
      return 'private.mp4';
    });
    render(<PostButton attempt={attempt} />);
    await press();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('keeps native errors and names private when a download fails', async () => {
    phone.download.mockRejectedValueOnce(new Error('private.mp4'));
    render(<PostButton attempt={attempt} />);
    await press();
    expect(screen.getByText('archivePublish.failed')).toBeTruthy();
    expect(phone.review).not.toHaveBeenCalled();
  });
});

describe('a send that stays in their own photos', () => {
  const linked: Attempt = { ...attempt, bytes: 1, link: 'here', version: versionText() };
  const edited = versionText({ edited: true });
  let openings: ReturnType<typeof fakeOpenings>;
  beforeEach(() => {
    openings = fakeOpenings();
    phone.openVideo.mockImplementation(openings.openVideo);
    phone.latest.mockResolvedValue({ ...linked, version: edited, startMs: 0 });
  });

  it('gets it from iCloud first, and holds it open for the review of how it is now', async () => {
    render(<PostButton attempt={linked} />);
    await press();
    act(() => openings.asked[0].progress(0.4));
    expect(screen.getByText('iCloud 0.4')).toBeTruthy();
    // Their edit came in during the download, so it is opened once more.
    await act(async () => openings.asked[0].opens('file:///photos/before.mov'));
    expect(openings.asked[0].release).toHaveBeenCalled();
    const [, video] = openings.asked;
    await act(async () => video.opens('file:///photos/one.mov'));
    const [draft] = phone.review.mock.calls[0];
    expect(draft).toMatchObject({
      bytes: 48_000_000,
      video: { uri: 'file:///photos/one.mov' },
      archive: { edit: { trim: { startMs: 0, endMs: 24000 } } },
    });
    expect(phone.download).not.toHaveBeenCalled();
    cleanup();
    expect(video.release).not.toHaveBeenCalled();
    draft.archive?.linked?.release();
    expect(video.release).toHaveBeenCalled();
    await draft.archive?.linked?.isSame();
    expect(phone.isSame).toHaveBeenCalledWith(expect.objectContaining({ version: edited }));
  });

  it('goes back to the button when they stop it, without an error', async () => {
    render(<PostButton attempt={linked} />);
    await press();
    act(() => openings.asked[0].progress(0.4));
    await press();
    expect(screen.getByText('post')).toBeTruthy();
    expect(screen.queryByText('archivePublish.failed')).toBeNull();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('lets go of it when it was cropped to another shape, or when they left', async () => {
    phone.latest.mockResolvedValue({ ...linked, width: 1280, height: 720 });
    const { unmount } = render(<PostButton attempt={linked} />);
    await press();
    await act(async () => openings.asked[0].opens('file:///photos/one.mov'));
    expect(screen.getByText(/post.sidewaysBody/)).toBeTruthy();
    expect(openings.asked[0].release).toHaveBeenCalled();
    await press();
    unmount();
    expect(openings.asked[1].release).toHaveBeenCalled();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('takes any shape on a build that can crop', async () => {
    phone.canCrop = true;
    phone.latest.mockResolvedValue({ ...linked, width: 1280, height: 720 });
    render(<PostButton attempt={{ ...linked, width: 1280, height: 720 }} />);
    await press();
    await act(async () => openings.asked[0].opens('file:///photos/one.mov'));
    expect(phone.review.mock.calls[0][0].video).toMatchObject({ width: 1280, height: 720 });
  });

  it('posts the copy in Boardsesh when there is one', async () => {
    render(<PostButton attempt={{ ...linked, isKept: true }} />);
    await press();
    expect(phone.download).toHaveBeenCalledWith('1');
    // The editor holds it from here, and must find the same file.
    expect(phone.holdBriefly).toHaveBeenCalledBefore(phone.download);
    expect(openings.asked).toEqual([]);
    phone.isSame.mockResolvedValueOnce(false);
    const [draft] = phone.review.mock.calls[0];
    await expect(draft.archive?.linked?.isSame()).resolves.toBe(false);
    expect(phone.isSame).toHaveBeenCalledWith(expect.objectContaining({ isKept: true }));
  });
});
