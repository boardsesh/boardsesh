import type { NoLinkReason } from '../../../modules/video-intake/src/library-contract';
import type { Links } from './links';

/** Copying this many needs no question. It is also as many as one import copies without links. */
export const mostCopies = 50;

/**
 * What the climber decides about videos that the phone gives no link for.
 * - `access`: they are not among the videos they gave us, and they can change that.
 * - `room`: Android keeps no more links for one app.
 * - `many`: nothing but a copy will do, and that is a lot of space.
 */
export type LinkQuestion = {
  about: 'access' | 'room' | 'many';
  count: number;
  /** What the copies take. Null when the phone didn't say it for each of them, which an iPhone never does. */
  bytes: number | null;
};
/** `again`: they may have changed the access in Settings, so look again. */
export type LinkAnswer = 'access' | 'again' | 'copy' | 'leave';

/** Why videos are copied that the climber expected to stay in their photos. `access`: they turned Photos off. */
export type CopyReason = 'access' | 'cloud' | 'unsupported';

export type Picked = {
  /** New in the library, in the order of the pick. */
  landed: readonly string[];
  /** Attempts and videos in review that were here before. */
  repeats: readonly string[];
  /** Places in the pick of the ones that have to be copied. */
  toCopy: readonly number[];
  /** Why each of `toCopy` has no link. Missing without any. */
  causes?: readonly NoLinkReason[];
  /** Missing when the climber asked for all of the copies. */
  copyReason?: CopyReason;
};

type Options = {
  links: Pick<Links, 'take'>;
  job: string;
  /** Places in the pick. */
  indexes: readonly number[];
  /** How big one is, where the phone says so before it is copied. */
  sizeOf: (index: number) => number | undefined;
  ask: (question: LinkQuestion) => Promise<LinkAnswer>;
  /** False once the climber stopped it or the account changed. Then nobody is asked and nothing else comes in. */
  wanted: () => boolean;
  /** Apple's own screen for a limited selection. Null where there is none, or where it can't help. */
  giveAccess: (() => Promise<unknown>) | null;
};

/**
 * Links what was picked, while the pick is open. A second one of a video is only stored when the climber says so, or
 * when there is no other way, and then they hear why.
 */
export async function linkPicked({ links, job, indexes, sizeOf, ask, wanted, giveAccess }: Options): Promise<Picked> {
  const landed = new Map<number, string>();
  const repeats = new Map<number, string>();
  const refusals = new Map<number, NoLinkReason>();
  const isIn = (index: number) => landed.has(index) || repeats.has(index);
  const take = async () => {
    if (!wanted()) {
      return;
    }
    const taken = await links.take(job).catch(() => null);
    refusals.clear();
    if (!taken) {
      if (wanted()) {
        // Without an answer from the phone they can still come in as copies.
        indexes.filter((index) => !isIn(index)).forEach((index) => refusals.set(index, 'unsupported'));
      }
      return;
    }
    for (const one of taken) {
      if (isIn(one.index)) {
        // Asked again, the ones that just came in look like repeats, or like refused when they were unticked.
        continue;
      }
      if ('reason' in one) {
        // With access to everything there is nothing more to give, and the phone has no link all the same.
        refusals.set(one.index, one.reason === 'access' && !giveAccess ? 'unsupported' : one.reason);
      } else if (!one.saved) {
        // Nothing the phone can measure. Reading the file itself tells what is wrong with it.
        refusals.set(one.index, 'unsupported');
      } else {
        (one.saved.isRepeat ? repeats : landed).set(one.index, one.saved.id);
      }
    }
  };
  const answerTo = async (about: LinkQuestion['about'], those: readonly number[]): Promise<LinkAnswer> => {
    const sizes = those.map(sizeOf);
    const bytes = sizes.every((size) => size !== undefined) ? sizes.reduce((sum, size) => sum + size, 0) : null;
    const answer = wanted() ? await ask({ about, count: those.length, bytes }) : 'leave';
    return wanted() ? answer : 'leave';
  };
  const refusedFor = (reason: NoLinkReason) => [...refusals].flatMap(([index, why]) => (why === reason ? [index] : []));

  await take();
  const toCopy: number[] = [];
  let unlinked = refusedFor('access');
  while (unlinked.length) {
    const answer = await answerTo('access', unlinked);
    if ((answer === 'access' && giveAccess) || answer === 'again') {
      if (answer === 'access') {
        // When that screen doesn't open, the same question comes again and they can still take copies.
        await giveAccess?.().catch(() => {});
      }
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
  if (noRoom.length && (await answerTo('room', noRoom)) === 'copy') {
    toCopy.push(...noRoom);
  }
  const inCloud = refusedFor('cloud');
  const forced = [...inCloud, ...refusedFor('unsupported')];
  const isMany = forced.length > mostCopies;
  if (forced.length && (!isMany || (await answerTo('many', forced)) === 'copy')) {
    toCopy.push(...forced);
  }
  const isTold = !isMany && forced.length > 0;
  // The reason is said about all of them, so one of another kind makes it the general one.
  const areAllInCloud = inCloud.length === toCopy.length;
  const copied = wanted() ? toCopy.sort((one, other) => one - other) : [];
  return {
    landed: [...landed.values()],
    repeats: [...repeats.values()],
    toCopy: copied,
    ...(copied.length ? { causes: copied.map((index) => refusals.get(index) ?? 'unsupported') } : {}),
    ...(isTold ? { copyReason: areAllInCloud ? ('cloud' as const) : ('unsupported' as const) } : {}),
  };
}
