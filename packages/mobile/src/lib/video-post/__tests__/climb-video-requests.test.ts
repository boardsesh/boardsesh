import { describe, expect, it } from 'vitest';
import { extractGraphqlCode } from '../../graphql/extract-error-message';
import * as blocks from '../../user-blocks/user-block-requests';
import * as reports from '../climb-video-report-requests';
import * as requests from '../climb-video-requests';

// Until the server of #9070, #9071, #9075, #9076 and #9078 is connected.
describe('climb video requests without a server', () => {
  it('answer like one with the feature switched off, so nobody sees a way to post or to watch', async () => {
    expect(await requests.climbVideoAccess()).toMatchObject({ canPost: false, canWatch: false, rulesAccepted: false });
    expect(await requests.climbVideos('kilter', 'abc')).toEqual([]);
    expect(await requests.userVideos('kim', 20, 0)).toEqual([]);
    expect(await reports.climbVideoReports(20, null)).toEqual({ items: [], nextCursor: null, totalCount: 0 });
    expect(await reports.climbVideoPostingStops(20, 0)).toEqual([]);
    expect(await blocks.blockedUsers()).toEqual([]);
  });

  it.each([
    ['post', () => requests.postClimbVideo({} as requests.PostClimbVideoInput)],
    ['play', () => requests.climbVideoPlayback('one')],
    ['delete', () => requests.deleteClimbVideo('one')],
    ['agree to the rules', () => requests.acceptClimbVideoRules(1)],
    ['report', () => reports.reportClimbVideo('one', 'ABUSE', null)],
    ['appeal', () => reports.appealClimbVideo('one', null)],
    ['take off a wall', () => reports.removeClimbVideoFromWall('one')],
    ['decide', () => reports.resolveClimbVideoReports('one', 'LEAVE_UP', 1, null)],
    ['stop somebody posting', () => reports.setClimbVideoPosting('kim', false)],
    ['block', () => blocks.blockUser('kim')],
    ['unblock', () => blocks.unblockUser('kim')],
  ])('refuse to %s, and never say it worked', async (_what, ask) => {
    const error: unknown = await ask().catch((reason: unknown) => reason);
    expect(extractGraphqlCode(error)).toBe('CLIMB_VIDEO_UNAVAILABLE');
  });
});
