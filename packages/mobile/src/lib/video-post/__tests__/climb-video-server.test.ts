import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit, moveTrim } from '@boardsesh/video-edit';
import type { VideoPost } from '../video-post';
import { CLIMB } from './fake-phone';

const requests = vi.hoisted(() => ({ postClimbVideo: vi.fn(), climbVideos: vi.fn(), deleteClimbVideo: vi.fn() }));
vi.mock('../climb-video-requests', () => requests);
import { climbVideoServer, explainTrouble, readTicket } from '../climb-video-server';
import { wallSizeRefusal } from '../../climb-videos/server-refuses';

const PART = 8 * 1024 * 1024;
const post: VideoPost = {
  version: 1,
  id: 'video-1',
  owner: 'alex',
  climb: { ...CLIMB, isMirror: true },
  boardUuid: null,
  wallSizeId: null,
  logUuid: null,
  isBoundToLog: false,
  edit: { ...moveTrim(defaultEdit(20_000), 20_000, 'end', 12_000), muted: true },
  clipMs: 20_000,
  file: 'video-1.mp4',
  bytes: PART + 5,
  isCut: false,
  stage: { kind: 'uploading' },
  percent: 0,
  landed: 0,
  asked: false,
  handedOver: false,
  isSentNatively: false,
  startedOver: false,
  earlierIds: [],
  mobileData: 'unasked',
};
const upload = {
  id: 'video-1',
  state: 'UPLOADING' as const,
  failure: null,
  partSize: PART,
  urls: ['https://parts/1', 'https://parts/2'],
  uploadedParts: [1],
};
const serverError = (code: string, extensions = {}) =>
  Object.assign(new Error('refused'), {
    response: { errors: [{ message: 'no', extensions: { code, ...extensions } }] },
  });

beforeEach(() => vi.clearAllMocks());

describe('asking to post', () => {
  it('only confirms public posting for a video approved after the notice', async () => {
    requests.postClimbVideo.mockResolvedValue(upload);
    await climbVideoServer.post({ ...post, confirmPublicBeta: true });
    expect(requests.postClimbVideo.mock.calls[0][0].confirmPublicBeta).toBe(true);
    await climbVideoServer.post(post);
    expect(requests.postClimbVideo.mock.calls[1][0].confirmPublicBeta).toBeUndefined();
    expect(explainTrouble(serverError('PUBLIC_BETA_CONFIRMATION_REQUIRED'))).toMatchObject({ kind: 'refused' });
  });

  it('sends the same words every time, and nothing about the phone', async () => {
    requests.postClimbVideo.mockResolvedValue(upload);
    await climbVideoServer.post(post);
    await climbVideoServer.post({ ...post, percent: 70, asked: true });
    const input = {
      id: 'video-1',
      boardName: 'kilter',
      climbUuid: 'climb-1',
      angle: 40,
      isMirror: true,
      bytes: PART + 5,
      trimStartMs: 0,
      trimEndMs: 12_000,
      muted: true,
      coverAtMs: null,
    };
    expect(requests.postClimbVideo.mock.calls).toEqual([[input], [input]]);
    // The board goes along when there is one, and there is no such field when there is none.
    expect(requests.postClimbVideo.mock.calls[0]?.[0]).not.toHaveProperty('boardUuid');
    await climbVideoServer.post({ ...post, boardUuid: 'board-1' });
    expect(requests.postClimbVideo).toHaveBeenLastCalledWith({ ...input, boardUuid: 'board-1' });
  });

  it('sends the trim, the sound and the cover of a video that goes up as it was picked', async () => {
    requests.postClimbVideo.mockResolvedValue(upload);
    const edit = { ...post.edit, trim: { startMs: 2000, endMs: 9000 }, muted: true, coverAtMs: 4000 };
    await climbVideoServer.post({ ...post, isCut: false, edit });
    expect(requests.postClimbVideo.mock.calls[0]?.[0]).toMatchObject({
      trimStartMs: 2000,
      trimEndMs: 9000,
      muted: true,
      coverAtMs: 4000,
    });
  });

  describe('with the size of the wall', () => {
    const sized = { ...post, wallSizeId: 10 };
    const unknown = (...fields: string[]) =>
      Object.assign(new Error('refused'), {
        response: {
          errors: fields.map((field) => ({
            message: `Variable "$input" got invalid value; Field "${field}" is not defined by type "PostClimbVideoInput".`,
          })),
        },
      });
    const places = () =>
      requests.postClimbVideo.mock.calls.map(([input]) => [input.boardUuid, input.wallSizeId, input.tickUuid]);

    it('says it instead of a board, and never both', async () => {
      requests.postClimbVideo.mockResolvedValue(upload);
      await climbVideoServer.post(sized);
      await climbVideoServer.post({ ...sized, boardUuid: 'board-1' });
      await climbVideoServer.post(post);
      expect(places()).toEqual([
        [undefined, 10, undefined],
        ['board-1', undefined, undefined],
        [undefined, undefined, undefined],
      ]);
      expect(requests.postClimbVideo.mock.calls[2][0]).not.toHaveProperty('wallSizeId');
    });

    it('posts without it to a server from before sizes, still on its log', async () => {
      requests.postClimbVideo.mockRejectedValueOnce(unknown('wallSizeId')).mockResolvedValue(upload);
      await climbVideoServer.post({ ...sized, logUuid: 'log-1', isBoundToLog: true });
      expect(places()).toEqual([
        [undefined, 10, 'log-1'],
        [undefined, undefined, 'log-1'],
      ]);
      // So nobody is offered one from here on.
      expect(wallSizeRefusal.isRefused()).toBe(true);
      wallSizeRefusal.forget();
    });

    it('leaves out both that a server older still does not know, unless the log is what keeps it private', async () => {
      const older = async (input: object) => {
        const fields = ['wallSizeId', 'tickUuid'].filter((field) => field in input);
        if (fields.length > 0) {
          throw unknown(...fields);
        }
        return upload;
      };
      requests.postClimbVideo.mockImplementation(older);
      await climbVideoServer.post({ ...sized, logUuid: 'log-1' });
      expect(places().at(-1)).toEqual([undefined, undefined, undefined]);
      await expect(climbVideoServer.post({ ...sized, logUuid: 'log-1', isBoundToLog: true })).rejects.toThrow(
        'refused',
      );
    });
  });

  describe('on a log', () => {
    const onLog = { ...post, logUuid: 'log-1' };
    const names = () => requests.postClimbVideo.mock.calls.map(([input]) => input.tickUuid);
    /** What GraphQL says about an input field that it never heard of. */
    const olderServer = Object.assign(new Error('refused'), {
      response: {
        errors: [
          {
            message:
              'Variable "$input" got invalid value; Field "tickUuid" is not defined by type "PostClimbVideoInput".',
          },
        ],
      },
    });

    it('names the log when there is one', async () => {
      requests.postClimbVideo.mockResolvedValue(upload);
      await climbVideoServer.post(onLog);
      await climbVideoServer.post(post);
      expect(names()).toEqual(['log-1', undefined]);
      expect(requests.postClimbVideo.mock.calls[1][0]).not.toHaveProperty('tickUuid');
    });

    it('goes without it to a server that knows no logs', async () => {
      requests.postClimbVideo.mockRejectedValueOnce(olderServer).mockResolvedValue(upload);
      await climbVideoServer.post(onLog);
      expect(names()).toEqual(['log-1', undefined]);
    });

    it('never does that with a log that not everyone can see: that server would show it to all', async () => {
      requests.postClimbVideo.mockRejectedValue(olderServer);
      await expect(climbVideoServer.post({ ...onLog, isBoundToLog: true })).rejects.toBe(olderServer);
      expect(names()).toEqual(['log-1']);
    });

    it('asks an older server for a refusal too when the page did not know the log', async () => {
      requests.postClimbVideo.mockRejectedValue(olderServer);
      await expect(climbVideoServer.post({ ...post, isBoundToLog: true })).rejects.toBe(olderServer);
      // Null is there on purpose: a server that knows no logs refuses the field, and one that does finds the log.
      expect(names()).toEqual([null]);
    });

    it('tries nothing else after any other answer', async () => {
      requests.postClimbVideo.mockRejectedValue(serverError('CLIMB_VIDEO_LIMIT'));
      await expect(climbVideoServer.post(onLog)).rejects.toThrow('refused');
      expect(names()).toEqual(['log-1']);
    });
  });

  it.each([
    ['another video', { id: 'video-2' }],
    ['a link too few', { urls: ['https://parts/1'] }],
    ['no part size', { partSize: 0 }],
    ['a link that is not encrypted', { urls: ['https://parts/1', 'http://parts/2'] }],
  ])('refuses an answer about %s', (_, change) => {
    expect(() => readTicket(post, { ...upload, ...change })).toThrow('another upload');
  });

  it('takes an answer without links once nothing is left to send', () => {
    expect(readTicket(post, { ...upload, state: 'PROCESSING', partSize: 0, urls: [] }).urls).toEqual([]);
  });

  it('says why it failed in the words of the queue', () => {
    const failed = { ...upload, state: 'FAILED' as const, failure: 'TOO_LONG' as const, urls: [] };
    expect(readTicket(post, failed).failure).toBe('too-long');
    expect(readTicket(post, upload).failure).toBeNull();
  });
});

describe('asking how it is doing', () => {
  it('finds its own video on the climb', async () => {
    requests.climbVideos.mockResolvedValue([
      { id: 'video-9', state: 'READY', failure: null },
      { id: 'video-1', state: 'FAILED', failure: 'NO_VIDEO' },
    ]);
    await expect(climbVideoServer.find(post)).resolves.toEqual({ state: 'FAILED', failure: 'no-video' });
    expect(requests.climbVideos).toHaveBeenCalledWith('kilter', 'climb-1');
    requests.climbVideos.mockResolvedValue([{ id: 'video-1', state: 'FAILED', failure: 'A_NEW_REASON' }]);
    await expect(climbVideoServer.find(post)).resolves.toEqual({ state: 'FAILED', failure: 'internal' });
    requests.climbVideos.mockResolvedValue([]);
    await expect(climbVideoServer.find(post)).resolves.toBeNull();
  });
});

describe('explainTrouble', () => {
  it.each([
    ['CLIMB_VIDEO_SLOT_TAKEN', { kind: 'refused', reason: 'slot-taken' }],
    ['CLIMB_VIDEO_LIMIT', { kind: 'refused', reason: 'limit' }],
    ['CLIMB_VIDEO_RULES', { kind: 'refused', reason: 'rules' }],
    ['CLIMB_VIDEO_POSTING_STOPPED', { kind: 'refused', reason: 'stopped' }],
    ['CLIMB_VIDEO_ID_REUSED', { kind: 'refused', reason: 'internal' }],
    ['CLIMB_VIDEO_UNAVAILABLE', { kind: 'refused', reason: 'unavailable' }],
    ['GRAPHQL_VALIDATION_FAILED', { kind: 'refused', reason: 'unavailable' }],
    ['INTERNAL_SERVER_ERROR', { kind: 'dropped' }],
    ['UNAUTHENTICATED', { kind: 'later', ms: 60_000 }],
    ['RATE_LIMITED', { kind: 'later', ms: 60_000 }],
    ['CLIMB_VIDEO_BUSY', { kind: 'later', ms: 60_000 }],
  ])('reads %s', (code, trouble) => {
    expect(explainTrouble(serverError(code))).toEqual(trouble);
  });

  it('waits as long as the server says', () => {
    expect(explainTrouble(serverError('RATE_LIMITED', { retryAfterSeconds: 7 }))).toEqual({ kind: 'later', ms: 7_000 });
  });

  it.each([
    ['a dead network', new TypeError('Network request failed')],
    ['a part that was turned down', new Error('Part 3 was turned down with 404')],
    ['nothing at all', undefined],
  ])('tries again after %s', (_, error) => {
    expect(explainTrouble(error)).toEqual({ kind: 'dropped' });
  });
});
