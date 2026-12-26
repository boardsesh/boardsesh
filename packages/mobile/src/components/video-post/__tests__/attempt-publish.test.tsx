// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { VideoDraft } from '../open-post-video';

const phone = vi.hoisted(() => ({
  enabled: false,
  canPost: true,
  current: true,
  download: vi.fn(),
  update: vi.fn(),
  userVideos: vi.fn(),
  review: vi.fn<(draft: VideoDraft) => void>(),
  player: vi.fn(),
  confirm: vi.fn(),
  queued: [] as unknown[],
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../InlineSheetError', () => ({
  InlineSheetError: ({ visible, message }: { visible: boolean; message: string }) => (visible ? message : null),
}));
vi.mock('../../../lib/attempts/use-archive', () => ({
  currentArchive: () => null,
  useArchive: () => ({
    owner: 'alex',
    current: () => phone.current,
    download: phone.download,
    edit: phone.update,
    change: async (ids: string[], work: (id: string) => Promise<void>) => {
      await Promise.all(ids.map(work));
    },
  }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => phone.enabled }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => true }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({ userVideos: phone.userVideos }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => phone.queued }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ rulesAccepted: true }) }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.canPost, canWatch: true }),
}));
vi.mock('../open-post-video', () => ({ openPostVideo: phone.review }));
vi.mock('../../video-player/open-video', () => ({ openVideo: phone.player }));

import type { Attempt } from '../../../lib/attempts/types';
import { AttemptPublish } from '../AttemptPublish';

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
  Object.assign(phone, { enabled: true, canPost: true, current: true, queued: [] });
  phone.userVideos.mockResolvedValue([]);
  phone.download.mockResolvedValue('private.mp4');
  phone.update.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('sharing a library send', () => {
  it('only offers a send when both gates are open and never starts a request on selection', () => {
    phone.enabled = false;
    const view = render(<AttemptPublish attempt={attempt} />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.enabled = true;
    view.rerender(<AttemptPublish attempt={{ ...attempt, outcome: 'try' }} />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.canPost = false;
    view.rerender(<AttemptPublish attempt={attempt} />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.canPost = true;
    view.rerender(<AttemptPublish attempt={attempt} />);
    expect(screen.getByRole('button')).toBeTruthy();
    expect(phone.userVideos).not.toHaveBeenCalled();
    expect(phone.download).not.toHaveBeenCalled();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('opens a muted review with the saved trim and sets the post reference only after Post', async () => {
    render(<AttemptPublish attempt={attempt} />);
    await press();
    expect(phone.userVideos).toHaveBeenCalledWith('alex', 100, 0);
    const [draft] = phone.review.mock.calls[0];
    expect(draft.archive).toMatchObject({
      owner: 'alex',
      edit: { trim: { startMs: 3000, endMs: 24000 }, muted: true, coverAtMs: 8000 },
    });
    expect(draft.target.climb).toEqual({
      boardName: 'kilter',
      uuid: 'climb',
      name: 'The ridge',
      angle: 40,
      isMirror: false,
    });
    expect(phone.update).not.toHaveBeenCalled();
    draft.archive?.onQueued('post', null);
    expect(phone.update).toHaveBeenCalledWith(attempt.id, { postId: 'post' });
  });

  it('hands over the log it is filed under and when it was filmed, and is filed under the one it went on', async () => {
    render(<AttemptPublish attempt={{ ...attempt, tickUuid: 'log-1' }} />);
    await press();
    const [draft] = phone.review.mock.calls[0];
    expect([draft.target.logUuids, draft.filmedMs]).toEqual([['log-1'], attempt.recordedAt]);
    draft.archive?.onQueued('post', { uuid: 'log-1', angle: 40, isMirror: false });
    expect(phone.update).toHaveBeenLastCalledWith(attempt.id, { postId: 'post' });
    draft.archive?.onQueued('post', { uuid: 'log-2', angle: 45, isMirror: true });
    expect(phone.update).toHaveBeenLastCalledWith(attempt.id, {
      postId: 'post',
      tickUuid: 'log-2',
      sessionId: null,
      angle: 45,
      isMirror: true,
    });
  });

  it('opens the posted video to manage it and never replaces it in the background', async () => {
    phone.userVideos
      .mockResolvedValueOnce(Array.from({ length: 100 }, () => ({ climbUuid: 'another' })))
      .mockResolvedValueOnce([{ id: 'old', state: 'READY', isMine: true, boardName: 'kilter', climbUuid: 'climb' }]);
    phone.confirm.mockResolvedValue(true);
    render(<AttemptPublish attempt={attempt} />);
    await press();
    expect(phone.player).toHaveBeenCalledWith({ video: expect.objectContaining({ id: 'old' }) });
    expect(phone.download).not.toHaveBeenCalled();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it.each(['queued', 'uploading', 'almost-live'])('never posts what a batch sent up already: %s', async (kind) => {
    const climb = { boardName: 'kilter', uuid: 'climb', name: 'The ridge', angle: 40, isMirror: false };
    phone.queued = [{ id: 'from-batch', climb, edit: defaultEdit(30_000), clipMs: 30_000, status: { kind } }];
    phone.confirm.mockResolvedValue(false);
    render(<AttemptPublish attempt={attempt} />);
    await press();
    expect(phone.confirm).toHaveBeenCalledOnce();
    expect([phone.download, phone.review].map(({ mock }) => mock.calls)).toEqual([[], []]);
  });

  it('ignores a personal-cloud response after sign-out', async () => {
    phone.download.mockImplementationOnce(async () => {
      phone.current = false;
      return 'private.mp4';
    });
    render(<AttemptPublish attempt={attempt} />);
    await press();
    expect(phone.review).not.toHaveBeenCalled();
  });

  it('keeps native errors and names private when a download fails', async () => {
    phone.download.mockRejectedValueOnce(new Error('private.mp4'));
    render(<AttemptPublish attempt={attempt} />);
    await press();
    expect(screen.getByText('archivePublish.failed')).toBeTruthy();
    expect(phone.review).not.toHaveBeenCalled();
  });
});
