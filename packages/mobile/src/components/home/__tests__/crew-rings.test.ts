import { describe, expect, it } from 'vitest';
import { crewRings, type CrewRingsInput } from '../crew-rings';
import { liveSession, videoRing } from './crew-rings-fixture';

const rings = (input: Partial<CrewRingsInput>) =>
  crewRings({ viewerId: 'me', sessions: [], videoRings: [], gone: new Set(), marks: null, ...input });
/** Who is in the row, with what their ring says and what a tap plays. */
const summary = (input: Partial<CrewRingsInput>) =>
  rings(input).map((ring) =>
    ring.kind === 'live'
      ? `${ring.userId} live in ${ring.session.sessionId}`
      : `${ring.userId} ${ring.newCount} new: ${ring.videos.map(({ id }) => id).join(' ')}`,
  );

describe('who is in the crew rings', () => {
  it('is live first in the order of the sessions, then who has something new, then who was watched, each by who posted last', () => {
    expect(
      summary({
        sessions: [liveSession('s1', ['maya', 'tom']), liveSession('s2', ['jo'])],
        videoRings: [videoRing('old', [3]), videoRing('seen', [20], { watched: [20] }), videoRing('newest', [22, 21])],
      }),
    ).toEqual([
      'maya live in s1',
      'tom live in s1',
      'jo live in s2',
      'newest 2 new: newest-22 newest-21',
      'old 1 new: old-3',
      'seen 0 new: seen-20',
    ]);
  });

  it('is one ring for somebody who is on a wall and posted videos, and live wins', () => {
    expect(
      summary({
        sessions: [liveSession('s1', ['maya']), liveSession('s2', ['maya'])],
        videoRings: [videoRing('maya', [22])],
      }),
    ).toEqual(['maya live in s1']);
  });

  it('leaves out who they do not follow, themselves, and a session that nobody is connected to', () => {
    expect(
      summary({
        sessions: [
          liveSession('s1', ['me', 'maya', 'stranger'], { followedParticipantIds: ['me', 'maya'] }),
          liveSession('quiet', ['tom'], { participantCount: 0 }),
          liveSession('board', ['stranger'], { followedParticipantIds: [], reasons: ['FOLLOWED_BOARD'] }),
        ],
      }),
    ).toEqual(['maya live in s1']);
  });

  it('knows a followed host by the host when the first names of a big session leave them out', () => {
    const host = { userId: 'jo', displayName: 'Jo', avatarUrl: null };
    expect(
      summary({
        sessions: [liveSession('s1', ['a', 'b'], { host, followedParticipantIds: ['jo'], participantCount: 9 })],
      }),
    ).toEqual(['jo live in s1']);
  });

  it('never has somebody who was blocked on this phone, or a video that is gone from it', () => {
    expect(
      summary({
        sessions: [liveSession('s1', ['sam'])],
        videoRings: [videoRing('sam', [22]), videoRing('kim', [21, 20]), videoRing('all-gone', [19])],
        gone: new Set(['sam', 'kim-21', 'all-gone-19']),
      }),
    ).toEqual(['kim 1 new: kim-20']);
  });
});

describe('what is new', () => {
  it('starts a tap at the first unwatched video, and has all of them to watch again when there is none', () => {
    expect(
      summary({
        videoRings: [videoRing('kim', [22, 21, 20], { watched: [22] }), videoRing('jo', [9, 8], { watched: [9, 8] })],
      }),
    ).toEqual(['kim 2 new: kim-21 kim-20', 'jo 0 new: jo-9 jo-8']);
  });

  it('counts the ones that did not fit in the list as well', () => {
    const [ring] = rings({ videoRings: [videoRing('kim', [22, 21, 20, 19, 18], { changes: { unwatchedCount: 7 } })] });
    expect(ring).toMatchObject({ newCount: 7 });
  });

  it('goes by the marks of this phone only while the server keeps no history', () => {
    const videoRings = [videoRing('kim', [22, 21, 20], { changes: { unwatchedCount: 8 } })];
    const kim = (day: number) => ({ kim: `2026-12-${day}T10:00:00.000Z` });
    expect(summary({ videoRings, marks: kim(22) })).toEqual(['kim 0 new: kim-22 kim-21 kim-20']);
    const both = [...videoRings, videoRing('old', [3])];
    expect(summary({ videoRings: both, marks: kim(22) })).toEqual([
      'old 1 new: old-3',
      'kim 0 new: kim-22 kim-21 kim-20',
    ]);
    // They posted another one since.
    expect(summary({ videoRings, marks: kim(21) })).toEqual(['kim 1 new: kim-22']);
    expect(rings({ videoRings, marks: {} })).toMatchObject([{ newCount: 8 }]);
    expect(rings({ videoRings, marks: null })).toMatchObject([{ newCount: 8 }]);
  });
});
