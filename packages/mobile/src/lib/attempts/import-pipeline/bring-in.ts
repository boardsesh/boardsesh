import { startImport } from '../import-job';
import {
  FIRST_BYTES_MS,
  importJob,
  isImportBusy,
  subscribeImport,
  type ImportOwner,
  type IntakeItem,
} from '../import-job-state';
import { mostCopies } from '../link-picked';
import { answerLinks } from './link-answers';
import type { RunRecord } from './run-record';
import type { HeldCopies, OpenPicked } from './state';

type Ends = {
  /** The copies are through. `isCut`: somebody stopped them. */
  onOver: (isCut: boolean) => void;
  /** They started. Also later, when what failed is tried again by the climber or because the app came back. */
  onBusy: () => void;
};

/**
 * Follows the copies that were started with this owner, and no others. The review can bring videos into the same
 * library. `places` says where each of ours is in the run's `videos`.
 */
function followCopies(record: RunRecord, owner: ImportOwner, places: readonly number[], { onOver, onBusy }: Ends) {
  let state: 'new' | 'busy' | 'over' = 'new';
  const leave = () => {
    stop();
    record.leaveCopies = null;
  };
  const look = () => {
    const job = importJob();
    const isOurs = job?.owner === owner;
    if (!isOurs && job?.phase === 'choosing') {
      // The picker is open for more. These come back when nothing is chosen there.
      return;
    }
    if (isOurs && job.phase === 'importing') {
      if (state !== 'busy') {
        state = 'busy';
        onBusy();
      }
      return;
    }
    if (isOurs) {
      job.slots.forEach(({ index, problem = 'unreadable' }) => record.fail(places[index], problem));
    } else {
      leave();
    }
    if (state !== 'over' && record.archive.current()) {
      state = 'over';
      onOver(!isOurs && record.hasLeftToDo());
    }
  };
  const stop = subscribeImport(look);
  record.leaveCopies = leave;
  look();
}

/** A copy that landed, also when the climber had given up on it a moment before. */
const settleIn =
  (record: RunRecord, places: readonly number[]) =>
  (index: number, { id, isRepeat }: { id: string; isRepeat: boolean }) => {
    record.settle(places[index], { state: isRepeat ? 'repeat' : 'landed', clipId: id, problem: null });
    const { done, total } = record.now.progress.copying;
    record.count('copying', { done: done + 1, total });
  };

const bytesOf = (items: readonly IntakeItem[]) =>
  items.reduce<number | null>((sum, { bytes }) => (sum === null || bytes === undefined ? null : sum + bytes), 0);

/** The picker, the links, and the copies of the rest. Answers like `startImport`, as soon as the copies are started. */
export async function bringPicked(
  record: RunRecord,
  open: OpenPicked,
  roomLeft: () => number,
  /** `onTaken`: something was chosen, so this run takes the place of the last. */
  { onTaken, ...ends }: Ends & { onTaken: () => void },
) {
  const { archive } = record;
  const answers = answerLinks(roomLeft);
  const places: number[] = [];
  const held: HeldCopies[] = [];
  const openFor = async (wanted: () => boolean, onPicked: (count: number) => void) => {
    const intake = await open({
      archive,
      wanted,
      ask: answers.ask,
      onPicked: (count) => {
        record.begin(count);
        onPicked(count);
      },
    });
    if (!intake) {
      return null;
    }
    const { items, release, isCopied } = intake;
    // The files of an older picker are here already, so there is nothing left to ask.
    const isHeld = !isCopied && items.length > mostCopies;
    const first = record.opened(intake, { withoutAccess: answers.withoutAccess(), isHeld });
    const own = items.map((_, index) => first + index);
    if (record.now.picked) {
      onTaken();
    }
    if (!isHeld || !wanted()) {
      places.push(...own);
      return intake;
    }
    held.push({ places: own, bytes: bytesOf(items), open: async () => intake, release });
    // The pick stays open for them, and the links go on.
    return { ...intake, items: [], release: () => {} };
  };
  const owner = record.nextImport();
  const outcome = await startImport(archive, openFor, record.session?.id, {
    owner,
    onSettled: settleIn(record, places),
    firstBytesMs: FIRST_BYTES_MS,
  });
  if (record.isRetired) {
    held.forEach(({ release }) => release());
    return outcome;
  }
  held.forEach((copies) => record.hold(copies));
  if (outcome === 'started') {
    followCopies(record, owner, places, ends);
  }
  return outcome;
}

/** The review may be bringing in videos of its own, or have its picker open. Nobody else starts any meanwhile. */
async function untilFree(record: RunRecord) {
  while (isImportBusy() && !record.isRetired) {
    const { leaveCopies } = record;
    await new Promise<void>((resolve) => {
      const go = () => {
        stop();
        record.leaveCopies = leaveCopies;
        resolve();
      };
      const stop = subscribeImport(() => {
        if (!isImportBusy()) {
          go();
        }
      });
      record.leaveCopies = () => {
        leaveCopies?.();
        go();
      };
    });
  }
}

/** The copies at these places: after a yes, or by the phone's ids after a restart. False when none of them started. */
export async function bringCopies(
  record: RunRecord,
  { places, open, release }: Pick<HeldCopies, 'places' | 'open' | 'release'>,
  ends: Ends,
) {
  const { archive, session } = record;
  record.takeTurn();
  // From here on the review can't start another one.
  record.enter('copying');
  await untilFree(record);
  if (record.isRetired) {
    release();
    return true;
  }
  record.takeTurn();
  record.enter('copying');
  record.count('copying', { done: 0, total: places.length });
  const owner = record.nextImport();
  const openJob = async () => {
    const intake = await open();
    record.copiesFrom(intake?.job);
    return intake;
  };
  const outcome = await startImport(archive, openJob, session?.id, {
    owner,
    onSettled: settleIn(record, places),
    firstBytesMs: FIRST_BYTES_MS,
  }).catch(() => 'dismissed' as const);
  if (outcome !== 'started') {
    release();
  }
  if (record.isRetired) {
    return true;
  }
  if (outcome !== 'started') {
    places.forEach((place) => record.fail(place, 'lost'));
    return false;
  }
  followCopies(record, owner, places, ends);
  return true;
}
