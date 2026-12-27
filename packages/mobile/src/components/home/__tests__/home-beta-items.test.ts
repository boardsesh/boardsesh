import { describe, expect, it } from 'vitest';
import { theirVideo } from '../../../dev/fixtures/videos';
import type { RecentBetaVideo } from '../../../lib/graphql/hooks';
import { homeBetaItems } from '../home-beta-items';

const reel = (name: string) => `https://www.instagram.com/reel/${name}/`;
const link = (name: string, climb_uuid = 'story-climb') =>
  ({ climbName: null, betaLink: { climb_uuid, link: reel(name), tick_uuid: null } }) as RecentBetaVideo;
const kims = theirVideo({ id: 'kims', linksElsewhere: [reel('Kims'), reel('KimsToo')] });
const sams = theirVideo({ id: 'sams' });
const links = [link('Alex'), link('Kims'), link('KimsToo'), link('Kims', 'another-climb')];
const names = (linksFirst: boolean) =>
  homeBetaItems([sams, kims], links, linksFirst).map((item) =>
    item.kind === 'video' ? item.video.id : `${item.video.betaLink.climb_uuid} ${item.video.betaLink.link}`,
  );
const ALEX = `story-climb ${reel('Alex')}`;
const ELSEWHERE = `another-climb ${reel('Kims')}`;

describe('Fresh beta', () => {
  it('has the videos and then the links that none of them stands in for', () => {
    expect(names(false)).toEqual(['sams', 'kims', ALEX, ELSEWHERE]);
  });

  it('puts a video where its link was when the links were on screen first, and once', () => {
    expect(names(true)).toEqual([ALEX, 'kims', ELSEWHERE, 'sams']);
  });
});
