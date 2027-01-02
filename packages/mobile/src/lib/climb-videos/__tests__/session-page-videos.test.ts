import type { BetaLinksGqlRow, SessionDetailTick } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { linkId, linkVideoId } from '../gone-videos';
import { betaOfSession, rowsOfSessionPage } from '../session-page-videos';
import { row } from './fixture';

const REEL = 'https://www.instagram.com/reel/aaa/';
const TIKTOK = 'https://www.tiktok.com/@user/video/12345';
const NONE: ReadonlySet<string> = new Set();

const betaLink = (link: string, changes: Partial<BetaLinksGqlRow> = {}): BetaLinksGqlRow => ({
  climbUuid: 'climb-1',
  link,
  foreignUsername: 'setter',
  angle: 40,
  thumbnail: null,
  isListed: true,
  createdAt: '2026-06-12T00:00:00.000Z',
  tickUuid: null,
  boardId: null,
  ...changes,
});
const tick = (uuid: string, ...betaLinks: BetaLinksGqlRow[]) => ({ uuid, betaLinks }) as SessionDetailTick;
const shown = (items: ReturnType<typeof betaOfSession>) =>
  items.map((item) => (item.kind === 'video' ? item.video.id : item.link.link));

describe('the beta of a session', () => {
  it('is the videos posted here, as the server lists them, and then the links', () => {
    const rows = [
      row({ id: 'new', logUuid: 'log-2', largePosterUrl: 'https://videos/new-large.jpg' }),
      row({ id: 'old', logUuid: 'log-9' }),
    ];
    const ticks = [tick('log-1', betaLink(REEL)), tick('log-2')];
    const items = betaOfSession(rows, ticks, NONE);
    expect(shown(items)).toEqual(['new', 'old', REEL]);
    // The second is on a log that the page does not have.
    expect(items.map((item) => item.tick?.uuid ?? null)).toEqual(['log-2', null, 'log-1']);
    expect(items.map((item) => (item.kind === 'video' ? item.largePosterUrl : 'link'))).toEqual([
      'https://videos/new-large.jpg',
      null,
      'link',
    ]);
  });

  it('loses a video that is gone', () => {
    expect(shown(betaOfSession([row({ id: 'a' }), row({ id: 'b' })], [], new Set(['a'])))).toEqual(['b']);
  });

  it('has a link once, however many logs it is on and however it is written', () => {
    const ticks = [
      tick('t1', betaLink(REEL)),
      tick('t2', betaLink(TIKTOK)),
      tick('t3', betaLink('https://instagram.com/reel/aaa/?igsh=tracking')),
    ];
    const items = betaOfSession([], ticks, NONE);
    expect(shown(items)).toEqual([REEL, TIKTOK]);
    expect(items.map((item) => item.tick?.uuid)).toEqual(['t1', 't2']);
  });

  it('has no card for a link to the same send as a video', () => {
    const rows = [row({ id: 'a', logUuid: 't1', linksElsewhere: [REEL] })];
    const ticks = [tick('t1', betaLink(REEL)), tick('t2', betaLink(TIKTOK))];
    expect(shown(betaOfSession(rows, ticks, NONE))).toEqual(['a', TIKTOK]);
  });

  it('leaves out what is not on Instagram or TikTok', () => {
    const links = [REEL, 'https://www.youtube.com/watch?v=abcdefg', 'https://example.com/beta'];
    expect(shown(betaOfSession([], [tick('t1', ...links.map((link) => betaLink(link)))], NONE))).toEqual([REEL]);
  });

  it('loses a reported link, on the one climb or on all of them', () => {
    const again = 'https://www.instagram.com/p/aaa/';
    const ticks = [tick('t1', betaLink(REEL), betaLink(TIKTOK)), tick('t2', betaLink(again, { climbUuid: 'climb-2' }))];
    const onOne = new Set([linkId({ climb_uuid: 'climb-1', link: REEL })]);
    expect(shown(betaOfSession([], ticks, onOne))).toEqual([TIKTOK, again]);
    expect(shown(betaOfSession([], ticks, new Set([linkVideoId(REEL)])))).toEqual([TIKTOK]);
  });

  it('is nothing without videos and links, and on a server that has no videos for a session', () => {
    expect(betaOfSession([], [tick('t1'), { uuid: 't2' } as SessionDetailTick], NONE)).toEqual([]);
    expect(rowsOfSessionPage({})).toEqual([]);
    expect(rowsOfSessionPage(null)).toBe(rowsOfSessionPage(undefined));
  });
});
