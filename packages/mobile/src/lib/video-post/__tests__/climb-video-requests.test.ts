import { describe, expect, it } from 'vitest';
import { extractGraphqlCode } from '../../graphql/extract-error-message';
import * as requests from '../climb-video-requests';

// Until #9070 is connected.
describe('climb video requests without a server', () => {
  it('answer like one with the feature switched off, so nobody sees a way to post or to watch', async () => {
    expect(await requests.climbVideoAccess()).toEqual({ canPost: false, canWatch: false });
    expect(await requests.climbVideos('kilter', 'abc')).toEqual([]);
    expect(await requests.userVideos('kim', 20, 0)).toEqual([]);
    const input = {} as requests.PostClimbVideoInput;
    for (const refused of [
      requests.postClimbVideo(input),
      requests.climbVideoPlayback('one'),
      requests.deleteClimbVideo('one'),
    ]) {
      const error: unknown = await refused.catch((reason: unknown) => reason);
      expect(extractGraphqlCode(error)).toBe('CLIMB_VIDEO_UNAVAILABLE');
    }
  });
});
