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
async function withPick<Result>(archive: Archive, limit: number, use: (job: string) => Promise<Result>) {
  if (!videoIntake) {
    return null;
  }
  const native = videoIntake;
  // An owner of its own. Android can end the app behind its picker, and an import takes what was chosen then.
  const owner = archive.key + '/find';
  let picked: Awaited<ReturnType<typeof pickJob>>;
  try {
    picked = await pickJob(native, { owner, limit, wanted: () => archive.current() });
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
};

/** The climber points at the video of one attempt. Null when they went back. */
export async function findVideo(
  archive: Archive,
  id: string,
  { isSure, isUnticked }: Finding,
): Promise<Repaired | null> {
  const { links } = archive;
  const isLimited = (await videoLibrary?.access()) === 'limited';
  if (isLimited && isUnticked) {
    await extendSelection(archive);
    return (await links.within([id])).has(id) ? 'done' : 'nothing';
  }
  return withPick(archive, 1, async (job) => {
    let repaired = await links.repair(id, job);
    if (repaired === 'access' && isLimited) {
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

export type Found = { found: number; left: number; reason: NoLinkReason | null };

/** Many at once, for a new phone. Null when they went back. */
export async function findVideos(archive: Archive): Promise<Found | null> {
  const { links } = archive;
  const before = await links.countUnmatched();
  const answer = async (reason: NoLinkReason | null = null) => {
    const left = await links.countUnmatched();
    return { found: Math.max(0, before - left), left, reason };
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
  const found = await withPick(archive, Math.max(50, before * 2), async (job) => {
    let taken = await links.take(job, { onlyKnown: true });
    if (access === 'limited' && taken.some((one) => 'reason' in one && one.reason === 'access')) {
      await extendSelection(archive);
      taken = await links.take(job, { onlyKnown: true });
    }
    return answer(mostOf(taken));
  });
  return found === 'room' ? answer('room') : found;
}
