import { and, eq } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { signedOut, viewer, type ClimbVideoWorld } from './climb-video-world';

type Target = { boardName: string; climbUuid: string };
/**
 * `signedOut` stands for a brand-new account too. Signed out nobody watches anything, but what
 * the rule would let a new account watch is what www counts for them (`countVideosForNewAccounts`).
 */
export type Person = keyof ClimbVideoWorld['people'] | 'signedOut';
/** `listed` is only for the climber's own: it is there to delete, with nothing to watch. */
export type Sight = 'watch' | 'listed' | 'nothing';

export const everybody: Person[] = [
  'signedOut',
  'stranger',
  'pending',
  'follower',
  'member',
  'insider',
  'setter',
  'owner',
];
export const watchedBy = (...people: Person[]): Partial<Record<Person, Sight>> =>
  Object.fromEntries(people.map((person) => [person, 'watch']));
export const onlyListed = { owner: 'listed' } as const;

function sightOf(list: ClimbVideo[], id: string): Sight {
  const video = list.find((candidate) => candidate.id === id);
  if (!video) {
    return 'nothing';
  }
  return video.posterUrl ? 'watch' : 'listed';
}

/** Who of the people in `world` gets to see a video, asked in every way there is to ask for one. */
export function climbVideoSight(world: Pick<ClimbVideoWorld, 'people'>) {
  /** What one person sees of a video: on the climb, on the climber's profile, and with its id in hand, in three ways. */
  async function look(
    person: Person,
    id: string,
    { boardName, climbUuid }: Target,
    userId: string = world.people.owner,
  ) {
    const ctx = person === 'signedOut' ? signedOut() : viewer(world.people[person]);
    const fits = (hlsUrl: string) => (hlsUrl.includes(id) ? 'watch' : 'wrong video');
    const link = await climbVideoQueries.climbVideoPlayback(null, { id }, ctx).then(
      ({ hlsUrl }) => fits(hlsUrl),
      (error: unknown) => {
        expect(error).toMatchObject({ message: 'Video unavailable', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } });
        return 'nothing';
      },
    );
    const [linked] = await climbVideoQueries.climbVideoPlaybacks(null, { ids: [id] }, ctx);
    const single = await climbVideoQueries.climbVideo(null, { id }, ctx);
    return {
      single: single ? sightOf([single], id) : 'nothing',
      batch: linked ? fits(linked.playback.hlsUrl) : 'nothing',
      climb: sightOf(await climbVideoQueries.climbVideos(null, { boardName, climbUuid }, ctx), id),
      profile: sightOf(await climbVideoQueries.userVideos(null, { userId }, ctx), id),
      link,
    };
  }

  /** For `signedOut`: what a new account could watch, and that signed out there is nothing at all. */
  async function lookSignedOut(id: string, on: Target) {
    const [row] = await db
      .select({ id: videos.id })
      .from(videos)
      .where(and(eq(videos.id, id), climbVideoWatchableCondition(null)));
    return { api: await look('signedOut', id, on), newAccount: row ? 'watch' : 'nothing' };
  }

  async function expectSight(id: string, on: Target, expected: Partial<Record<Person, Sight>>) {
    const seen: Partial<Record<Person, unknown>> = {};
    const wanted: Partial<Record<Person, unknown>> = {};
    const nothing = { climb: 'nothing', profile: 'nothing', single: 'nothing', link: 'nothing', batch: 'nothing' };
    for (const person of everybody) {
      const sight = expected[person] ?? 'nothing';
      if (person === 'signedOut') {
        seen[person] = await lookSignedOut(id, on);
        wanted[person] = { api: nothing, newAccount: sight };
        continue;
      }
      seen[person] = await look(person, id, on);
      const link = sight === 'watch' ? 'watch' : 'nothing';
      wanted[person] = { climb: sight, profile: sight, single: sight, link, batch: link };
    }
    expect(seen).toEqual(wanted);
  }

  return { look, expectSight };
}
