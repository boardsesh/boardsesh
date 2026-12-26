import type { NoLinkReason } from '../../../modules/video-intake/src/library-contract';
import type { Links } from './links';

/** Copying this many needs no question. It is also as many as one import copies without links. */
export const mostCopies = 50;

/**
 * What the climber decides about videos that the phone gives no link for.
 * - `access`: they are not among the videos they gave us.
 * - `room`: Android keeps no more links for one app.
 * - `many`: nothing but a copy will do, and that is a lot of space.
 */
export type LinkQuestion = { about: 'access' | 'room' | 'many'; count: number; canGiveAccess: boolean };
export type LinkAnswer = 'access' | 'copy' | 'leave';

/** Why the rest is copied, when nobody asked the climber. `access`: they turned Photos off. */
export type CopyReason = 'access' | 'cloud' | 'unsupported';

export type Picked = {
  /** New in the library, in the order of the pick. */
  landed: readonly string[];
  /** Attempts and videos in review that were here before. */
  repeats: readonly string[];
  /** Places in the pick of the ones that have to be copied. */
  toCopy: readonly number[];
  copyReason?: CopyReason;
};

type Options = {
  links: Pick<Links, 'take'>;
  job: string;
  /** Places in the pick. */
  indexes: readonly number[];
  ask: (question: LinkQuestion) => Promise<LinkAnswer>;
  /** Apple's own screen for a limited selection. Null where there is none, or where it can't help. */
  giveAccess: (() => Promise<unknown>) | null;
};

const refused = (indexes: readonly number[]) => indexes.map((index) => ({ index, reason: 'unsupported' as const }));

/**
 * Links what was picked, while the pick is open. A second one of a video is only stored when the climber says so, or
 * when there is no other way, and then they hear why.
 */
export async function linkPicked({ links, job, indexes, ask, giveAccess }: Options): Promise<Picked> {
  const landed = new Map<number, string>();
  const repeats = new Map<number, string>();
  const refusals = new Map<number, NoLinkReason>();
  const canGiveAccess = giveAccess !== null;
  const take = async () => {
    // Without an answer from the phone they can still come in as copies.
    const taken = await links.take(job).catch(() => refused(indexes));
    refusals.clear();
    for (const one of taken) {
      if ('reason' in one) {
        refusals.set(one.index, one.reason);
      } else if (!one.saved) {
        // Nothing the phone can measure. Reading the file itself tells what is wrong with it.
        refusals.set(one.index, 'unsupported');
      } else if (!landed.has(one.index)) {
        // Asked again, the ones that just came in look like repeats.
        (one.saved.isRepeat ? repeats : landed).set(one.index, one.saved.id);
      }
    }
  };
  const refusedFor = (reason: NoLinkReason) => [...refusals].flatMap(([index, why]) => (why === reason ? [index] : []));

  await take();
  const toCopy: number[] = [];
  let unlinked = refusedFor('access');
  while (unlinked.length) {
    const answer = await ask({ about: 'access', count: unlinked.length, canGiveAccess });
    if (answer === 'access' && giveAccess) {
      // When that screen doesn't open, the same question comes again and they can still take copies.
      await giveAccess().catch(() => {});
      await take();
      unlinked = refusedFor('access');
      continue;
    }
    if (answer === 'copy') {
      toCopy.push(...unlinked);
    }
    break;
  }
  const noRoom = refusedFor('room');
  if (noRoom.length && (await ask({ about: 'room', count: noRoom.length, canGiveAccess: false })) === 'copy') {
    toCopy.push(...noRoom);
  }
  const inCloud = refusedFor('cloud');
  const forced = [...inCloud, ...refusedFor('unsupported')];
  const isMany = forced.length > mostCopies;
  if (
    forced.length &&
    (!isMany || (await ask({ about: 'many', count: forced.length, canGiveAccess: false })) === 'copy')
  ) {
    toCopy.push(...forced);
  }
  const isTold = !isMany && forced.length > 0;
  return {
    landed: [...landed.values()],
    repeats: [...repeats.values()],
    toCopy: toCopy.sort((one, other) => one - other),
    ...(isTold ? { copyReason: inCloud.length === forced.length ? ('cloud' as const) : ('unsupported' as const) } : {}),
  };
}
