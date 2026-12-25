import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  accept: vi.fn(async (_version: number) => true),
  reported: vi.fn(),
  tryAgain: vi.fn(),
  posts: [] as { id: string; status: { kind: string; reason?: string } }[],
}));
vi.mock('../climb-video-requests', () => ({ acceptClimbVideoRules: app.accept }));
vi.mock('../video-posts', () => ({
  postViews: { all: () => app.posts },
  videoPosts: { tryAgain: app.tryAgain },
}));
vi.mock('../../env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../error-reporting', () => ({ reportHandledError: app.reported }));

import type { ClimbVideoAccess } from '../climb-video-requests';
import { videoAccessKey } from '../video-access-key';
import { agreeToRules, videoRulesUrl } from '../video-rules';

const KEY = videoAccessKey(1);
const access: ClimbVideoAccess = {
  canPost: true,
  canWatch: true,
  commentsOpen: true,
  rulesAccepted: false,
  rulesVersion: 3,
  postingStopped: false,
};
const refused = (code: string) => async () => {
  const errors = [{ message: code, extensions: { code } }];
  throw Object.assign(new Error(code), { response: { status: 200, errors } });
};
let client = new QueryClient();
const known = () => client.getQueryData<ClimbVideoAccess>(KEY);
const agree = () => agreeToRules(client, 1, access);

beforeEach(() => {
  vi.resetAllMocks();
  app.accept.mockResolvedValue(true);
  app.posts = [];
  client = new QueryClient();
  client.setQueryData(KEY, access);
});

describe('agreeing to the rules', () => {
  it('says yes to the version they read, and is not asked again', async () => {
    expect(await agree()).toBeNull();
    expect(app.accept).toHaveBeenCalledWith(3);
    expect(known()).toMatchObject({ rulesAccepted: true, rulesVersion: 3 });
    // The server has the last word.
    expect(client.getQueryState(KEY)?.isInvalidated).toBe(true);
  });

  it('counts while this phone only had last time’s answer', async () => {
    client = new QueryClient();
    await agree();
    expect(known()).toEqual({ ...access, rulesAccepted: true });
  });

  it('is not undone by an answer from before the yes', async () => {
    let answer = (_access: ClimbVideoAccess) => {};
    const before = client.fetchQuery({
      queryKey: KEY,
      queryFn: () => new Promise<ClimbVideoAccess>((resolve) => (answer = resolve)),
    });
    before.catch(() => {});
    await agree();
    answer(access);
    await before.catch(() => {});
    expect(known()?.rulesAccepted).toBe(true);
  });

  it('sends the videos that only waited for it, and no others', async () => {
    app.posts = [
      { id: 'waits', status: { kind: 'failed', reason: 'rules' } },
      { id: 'too-long', status: { kind: 'failed', reason: 'too-long' } },
      { id: 'on-its-way', status: { kind: 'uploading' } },
    ];
    await agree();
    expect(app.tryAgain.mock.calls).toEqual([['waits']]);
  });

  it.each([
    ['CLIMB_VIDEO_RULES', 'newer', 0],
    ['RATE_LIMITED', 'busy', 0],
    ['INTERNAL_SERVER_ERROR', 'failed', 1],
  ])('is not a yes after %s', async (code, trouble, reports) => {
    app.accept.mockImplementation(refused(code));
    app.posts = [{ id: 'waits', status: { kind: 'failed', reason: 'rules' } }];
    expect(await agree()).toBe(trouble);
    expect([known()?.rulesAccepted, app.tryAgain.mock.calls.length]).toEqual([false, 0]);
    expect(app.reported).toHaveBeenCalledTimes(reports);
    // Another version counts since a moment ago, so that number has to be asked for.
    expect(client.getQueryState(KEY)?.isInvalidated).toBe(trouble === 'newer');
  });
});

describe('the page with the rules', () => {
  it.each([
    ['en-US', 'https://www.boardsesh.com/video-rules'],
    ['de', 'https://www.boardsesh.com/de/video-rules'],
    ['nl', 'https://www.boardsesh.com/video-rules'],
  ])('is in the climber’s language: %s', (language, url) => expect(videoRulesUrl(language)).toBe(url));
});
