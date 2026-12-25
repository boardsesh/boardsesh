// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  account: 1,
  opened: [] as { video: { id: string }; commentsAt: unknown }[],
  alerts: [] as string[],
  read: [] as unknown[],
  happened: [] as string[],
}));
const server = vi.hoisted(() => ({ climbVideo: vi.fn(), climbVideos: vi.fn(), climbVideoAccess: vi.fn() }));
const inbox = vi.hoisted(() => ({ isInTheirInbox: vi.fn() }));

vi.mock('react-native', () => ({ Alert: { alert: (title: string) => app.alerts.push(title) } }));
vi.mock('react-i18next', async () => (await import('../../components/video-post/__tests__/english')).reactI18next);
vi.mock('../../components/notifications/use-leave-player-below', () => ({ useLeavePlayerBelow: () => () => {} }));
vi.mock('../../components/video-player/open-video', () => ({
  openVideo: (toWatch: (typeof app.opened)[number]) => {
    app.happened.push('video opened');
    app.opened.push(toWatch);
  },
}));
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../lib/graphql/hooks/use-notifications', () => ({
  useMarkGroupAsRead: () => ({ mutate: (group: unknown) => app.read.push(group) }),
}));
vi.mock('../../lib/video-post/climb-video-requests', () => server);
vi.mock('../../lib/video-post/climb-video-notice-requests', () => inbox);
vi.mock('../../providers/sheet-presentation-provider', () => ({
  useSheetPresentation: () => ({ dismissAllAndWait: async () => void app.happened.push('sheets closed') }),
}));

import { myRow, row } from '../../lib/climb-videos/__tests__/fixture';
import { useOpenPushedVideo } from '../use-open-pushed-video';
import type { VideoCommentPush } from '../video-comment-push';

const COMMENT: VideoCommentPush = {
  type: 'comment_on_climb_video',
  videoId: 'video-1',
  notificationUuid: 'notice-1',
  commentsAt: { commentUuid: 'comment-1', parentCommentUuid: null },
};
const REPLY: VideoCommentPush = {
  ...COMMENT,
  type: 'comment_reply',
  commentsAt: { commentUuid: 'reply-1', parentCommentUuid: 'comment-1' },
};
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
async function tap(...pushes: VideoCommentPush[]) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useOpenPushedVideo, { wrapper });
  pushes.forEach((push) => result.current(push));
  await settled();
}

beforeEach(() => {
  Object.assign(app, { account: 1, opened: [], alerts: [], read: [], happened: [] });
  server.climbVideo.mockReset().mockImplementation(async (id: string) => myRow({ id }));
  server.climbVideos.mockReset().mockResolvedValue([]);
  server.climbVideoAccess.mockReset().mockResolvedValue({ canWatch: true });
  inbox.isInTheirInbox.mockReset().mockResolvedValue(true);
});

describe('a tap on a push about a comment', () => {
  it('opens their own video at the comment, once no sheet is over it, and reads the notice', async () => {
    await tap(COMMENT);
    expect(app.opened).toEqual([
      expect.objectContaining({
        video: expect.objectContaining({ id: 'video-1' }),
        commentsAt: { commentUuid: 'comment-1', parentCommentUuid: null },
      }),
    ]);
    expect(app.happened).toEqual(['sheets closed', 'video opened']);
    expect(app.read).toEqual([{ type: 'comment_on_climb_video', entityType: 'climb_video', entityId: 'video-1' }]);
    expect(app.alerts).toEqual([]);
  });

  it('opens somebody else’s video at the reply', async () => {
    server.climbVideo.mockResolvedValue(row());
    await tap(REPLY);
    expect(app.opened.map(({ commentsAt }) => commentsAt)).toEqual([REPLY.commentsAt]);
    expect(inbox.isInTheirInbox).toHaveBeenCalledWith('notice-1');
  });

  it('says that it is gone, and leaves what is open alone', async () => {
    server.climbVideo.mockResolvedValue(null);
    await tap(COMMENT);
    expect([app.opened, app.happened, app.read, app.alerts]).toEqual([[], [], [], ['This video is gone']]);
  });

  it('opens only the last one they tapped', async () => {
    await tap(COMMENT, { ...COMMENT, videoId: 'video-2' });
    expect(app.opened.map(({ video }) => video.id)).toEqual(['video-2']);
    expect(app.happened).toEqual(['sheets closed', 'video opened']);
  });
});

describe('when somebody else is signed in', () => {
  const opensNothing = () =>
    expect([app.opened, app.happened, app.read, app.alerts]).toEqual([[], [], [], ["We can't open this"]]);

  it('never opens the video of whoever posted it', async () => {
    server.climbVideo.mockResolvedValue(row());
    await tap(COMMENT);
    opensNothing();
  });

  it('never opens a reply that was for the other account', async () => {
    inbox.isInTheirInbox.mockResolvedValue(false);
    await tap(REPLY);
    opensNothing();
  });

  it('nor one that doesn’t say which notice it is', async () => {
    await tap({ ...REPLY, notificationUuid: null });
    opensNothing();
  });

  it('opens nothing for the next account when they switch on the way', async () => {
    server.climbVideo.mockImplementation(async () => {
      app.account = 2;
      return myRow();
    });
    await tap(COMMENT);
    expect([app.opened, app.alerts, app.happened]).toEqual([[], [], []]);
  });
});
