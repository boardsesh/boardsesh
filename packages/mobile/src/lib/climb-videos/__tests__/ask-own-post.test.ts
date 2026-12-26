import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request }) }));

import { GET_OWN_CLIMB_VIDEO } from '@boardsesh/graphql/operations/log-extras';
import { askOwnPost } from '../ask-own-post';
import { logUuidRefusal } from '../server-refuses';
import { myRow, row } from './fixture';

const answers = (changes: object) =>
  request.mockResolvedValue({ climbVideoAccess: { canWatch: true }, profile: { id: 'alex' }, ...changes });

beforeEach(() => void request.mockReset());
afterEach(() => logUuidRefusal.forget());

describe('asking about a post of this climber', () => {
  it('brings the video, or null for one that is gone', async () => {
    answers({ climbVideo: myRow({ logUuid: 'log-2' }) });
    await expect(askOwnPost('video-1')).resolves.toMatchObject({ logUuid: 'log-2' });
    expect(request).toHaveBeenCalledWith(GET_OWN_CLIMB_VIDEO, { id: 'video-1' });
    answers({ climbVideo: null });
    await expect(askOwnPost('video-1')).resolves.toBeNull();
  });

  // Without a session, or with watching switched off, the server says null about every video of theirs.
  it.each([
    ['the session ended', { profile: null }],
    ['watching is off', { climbVideoAccess: { canWatch: false } }],
  ])('does not take null for gone when %s', async (_why, changes) => {
    answers({ climbVideo: null, ...changes });
    await expect(askOwnPost('video-1')).resolves.toBeUndefined();
  });

  it('says nothing about a video of somebody else', async () => {
    answers({ climbVideo: row() });
    await expect(askOwnPost('video-1')).resolves.toBeUndefined();
  });

  it('leaves a server alone that does not know the log of a video yet', async () => {
    request.mockRejectedValue(new Error('Cannot query field "logUuid" on type "ClimbVideo".'));
    await expect(askOwnPost('video-1')).resolves.toBeUndefined();
    await expect(askOwnPost('video-1')).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('passes on any other error, so it is tried again', async () => {
    request.mockRejectedValue(new Error('Network request failed'));
    await expect(askOwnPost('video-1')).rejects.toThrow('Network');
  });
});
