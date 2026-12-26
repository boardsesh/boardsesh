import { videoIntake } from '../../../modules/video-intake/src';
import { videoLibrary, type LibraryAccess, type NoLinkReason } from '../../../modules/video-intake/src/library';
import { canRead } from '../../lib/attempts/cant-play';
import type { Repaired, TakenLink } from '../../lib/attempts/links';
import type { Archive } from '../../lib/attempts/use-archive';
import { hadNoPicker, pickJob } from './pick-job';

/** Android keeps no more links than this for one app, and with none left its picker doesn't even open. */
const isFull = async () => {
  const room = await videoLibrary?.room().catch(() => null);
  return !!room && room.used >= room.most;
};

/** Apple's own screen for a limited selection. Only what was here before: a video ticked just now is no import. */
async function extendSelection({ links }: Archive) {
  const chosen = videoLibrary ? (await videoLibrary.extend()).chosen : [];
  await links.add(chosen, { onlyKnown: true });
  // One that was ticked again has the link it had.
  await links.wake();
  return chosen.length;
}

/** `null` when they went back. */
async function withPick<Result>(
  archive: Archive,
  options: { limit: number; isHere?: () => boolean; recovers?: boolean },
  use: (job: string) => Promise<Result>,
) {
  if (!videoIntake) {
    return null;
  }
  const native = videoIntake;
  // An owner of its own. Android can end the app behind its picker, and an import takes what was chosen then.
  const owner = archive.key + '/find';
  let picked: Awaited<ReturnType<typeof pickJob>>;
  try {
    const { limit, isHere, recovers } = options;
    picked = await pickJob(native, { owner, limit, recovers, wanted: () => archive.current() && isHere?.() !== false });
  } catch (failure) {
    if (hadNoPicker(failure) && (await isFull())) {
      return 'room' as const;
    }
    throw failure;
  }
  if (!picked) {
    return null;
  }
  try {
    return await use(picked.job);
  } finally {
    void native.release(picked.job).catch(() => {});
  }
}

/**
 * Lets the phone ask for access. On a new iPhone that alone can bring videos back. The ones they choose in that very
 * question are for this as well.
 */
export async function askForPhotos({ links }: Archive): Promise<LibraryAccess> {
  if (!videoLibrary) {
    return 'all';
  }
  const { access, chosen } = await videoLibrary.ask({ readChosen: true });
  if (canRead(access)) {
    await links.add(chosen, { onlyKnown: true });
    await links.wake();
  }
  return access;
}

type Finding = {
  /** Asked before a video that looks different takes its place. */
  isSure: () => Promise<boolean>;
  /** It was among the videos they gave us, so they can tick it again without looking for it first. */
  isUnticked: boolean;
  /** Whoever left meanwhile gets no other screen of the phone over the one they are on now. */
  isHere: () => boolean;
};

/** The climber points at the video of one attempt. Null when they went back. */
export async function findVideo(
  archive: Archive,
  id: string,
  { isSure, isUnticked, isHere }: Finding,
): Promise<Repaired | null> {
  const { links } = archive;
  const isLimited = (await videoLibrary?.access()) === 'limited';
  if (!isHere()) {
    return null;
  }
  if (isLimited && isUnticked) {
    const ticked = await extendSelection(archive);
    if ((await links.within([id])).has(id)) {
      return 'done';
    }
    // Without a new tick they only went back.
    return ticked ? 'nothing' : null;
  }
  return withPick(archive, { limit: 1, isHere }, async (job) => {
    let repaired = await links.repair(id, job);
    if (repaired === 'access' && isLimited && isHere()) {
      await extendSelection(archive);
      repaired = await links.repair(id, job);
    }
    if (repaired !== 'different') {
      return repaired;
    }
    return (await isSure()) && archive.current() ? links.repair(id, job, { evenDifferent: true }) : null;
  });
}

/** What kept most of them out. */
function mostOf(taken: readonly TakenLink[]): NoLinkReason | null {
  const counts = new Map<NoLinkReason, number>();
  for (const one of taken) {
    if ('reason' in one) {
      counts.set(one.reason, (counts.get(one.reason) ?? 0) + 1);
    }
  }
  return [...counts].sort(([, one], [, other]) => other - one)[0]?.[0] ?? null;
}

export type Found = {
  found: number;
  left: number;
  reason: NoLinkReason | null;
  /** Some could be looked at, and were other videos. */
  hasOthers: boolean;
};

/** Many at once, for a new phone. Null when they went back. */
export async function findVideos(archive: Archive): Promise<Found | null> {
  const { links } = archive;
  const before = await links.countUnmatched();
  const answer = async (reason: NoLinkReason | null = null, hasOthers = false) => {
    const left = await links.countUnmatched();
    return { found: Math.max(0, before - left), left, reason, hasOthers };
  };
  let access = (await videoLibrary?.access()) ?? 'all';
  if (access === 'unasked') {
    access = await askForPhotos(archive);
    const now = await answer();
    if (!canRead(access)) {
      return null;
    }
    // They just chose some, so another screen to choose from would only be in the way.
    if (access === 'limited' || !now.left) {
      return now;
    }
  }
  // Room for the ones around them, because nobody remembers exactly which ones they were.
  // What they chose before Android ended the app behind its picker still counts, because nothing new comes in here.
  const found = await withPick(archive, { limit: Math.max(50, before * 2), recovers: true }, async (job) => {
    let taken = await links.take(job, { onlyKnown: true });
    if (access === 'limited' && taken.some((one) => 'reason' in one && one.reason === 'access')) {
      try {
        await extendSelection(archive);
        taken = await links.take(job, { onlyKnown: true });
      } catch {
        // The ones found before that are still found.
      }
    }
    return answer(
      mostOf(taken),
      taken.some((one) => 'saved' in one && !one.saved),
    );
  });
  return found === 'room' ? answer('room') : found;
}
