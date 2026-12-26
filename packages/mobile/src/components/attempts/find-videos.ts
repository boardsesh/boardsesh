import { videoIntake } from '../../../modules/video-intake/src';
import { videoLibrary, type LibraryAccess } from '../../../modules/video-intake/src/library';
import { canRead } from '../../lib/attempts/cant-play';
import type { Repaired } from '../../lib/attempts/links';
import type { Archive } from '../../lib/attempts/use-archive';
import { pickJob } from './pick-job';

/** An iPhone may only show its own screen for a selection when that is what the climber gave us. */
async function extendSelection({ links }: Archive) {
  const chosen = videoLibrary ? (await videoLibrary.extend()).chosen : [];
  // Only what was here before. A video they tick for the first time is not an import.
  await links.add(chosen, { onlyKnown: true });
  // One that was ticked again has the link it had.
  await links.wake();
  return chosen.length;
}

async function withPick<Result>(archive: Archive, limit: number, use: (job: string) => Promise<Result>) {
  if (!videoIntake) {
    return null;
  }
  const native = videoIntake;
  const picked = await pickJob(native, { owner: archive.key, limit, wanted: () => archive.current() });
  if (!picked) {
    return null;
  }
  try {
    return await use(picked.job);
  } finally {
    void native.release(picked.job).catch(() => {});
  }
}

/** Lets the phone ask for access. On a new iPhone that alone can bring videos back. */
export async function askForPhotos({ links }: Archive): Promise<LibraryAccess> {
  if (!videoLibrary) {
    return 'all';
  }
  const { access } = await videoLibrary.ask({ readChosen: false });
  if (canRead(access)) {
    await links.wake();
  }
  return access;
}

/**
 * The climber points at the video of one attempt. Null when they went back. `isSure` is asked before a video that
 * looks different takes its place.
 */
export async function findVideo(
  archive: Archive,
  id: string,
  isSure: () => Promise<boolean>,
): Promise<Repaired | null> {
  const { links } = archive;
  if ((await videoLibrary?.access()) === 'limited') {
    const chosen = await extendSelection(archive);
    if ((await links.within([id])).has(id)) {
      return 'done';
    }
    return chosen ? 'nothing' : null;
  }
  return withPick(archive, 1, async (job) => {
    const repaired = await links.repair(id, job);
    if (repaired !== 'different') {
      return repaired;
    }
    return (await isSure()) && archive.current() ? links.repair(id, job, { evenDifferent: true }) : null;
  });
}

/** Many at once, for a new phone. Null when they went back. */
export async function findVideos(archive: Archive): Promise<{ found: number; left: number } | null> {
  const { links } = archive;
  const before = await links.countUnmatched();
  const answer = async () => {
    const left = await links.countUnmatched();
    return { found: Math.max(0, before - left), left };
  };
  let access = (await videoLibrary?.access()) ?? 'all';
  if (access === 'unasked') {
    access = await askForPhotos(archive);
    const now = await answer();
    if (!canRead(access) || !now.left) {
      return now.found ? now : null;
    }
  }
  if (access === 'limited') {
    return (await extendSelection(archive)) || (await answer()).found ? answer() : null;
  }
  // Room for the ones around them, because nobody remembers exactly which ones they were.
  return withPick(archive, Math.max(50, before * 2), async (job) => {
    await links.take(job, { onlyKnown: true });
    return answer();
  });
}
