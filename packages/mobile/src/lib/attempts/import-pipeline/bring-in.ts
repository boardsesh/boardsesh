import { startImport } from '../import-job';
import { importJob, subscribeImport, type Intake } from '../import-job-state';
import { answerLinks } from './link-answers';
import type { RunRecord } from './run-record';
import type { OpenPicked } from './state';

type Ends = {
  /** The copies are through. `isCut`: somebody stopped them. */
  onOver: (isCut: boolean) => void;
  /** They started. Also later, when what failed is tried again by the climber or because the app came back. */
  onBusy: () => void;
};

/** Follows the copies of `import-job`. `places` says where each of them is in the run's `videos`. */
function followCopies(record: RunRecord, places: readonly number[], { onOver, onBusy }: Ends) {
  let state: 'new' | 'busy' | 'over' = 'new';
  const leave = () => {
    stop();
    record.leaveCopies = null;
  };
  const look = () => {
    const job = importJob();
    if (job?.phase === 'choosing') {
      // The picker is open for more. These come back when nothing is chosen there.
      return;
    }
    const isOurs = job?.archive === record.archive;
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
    if (intake) {
      const first = record.opened(intake, answers, answers.copiesOf(intake));
      places.push(...intake.items.map((_, index) => first + index));
      if (record.now.picked) {
        onTaken();
      }
    }
    return intake;
  };
  const outcome = await startImport(archive, openFor, record.session?.id, settleIn(record, places));
  if (outcome === 'started' && !record.isRetired) {
    followCopies(record, places, ends);
  }
  return outcome;
}

/** After a restart: the videos at these places again, by the phone's ids. */
export async function bringAgain(
  record: RunRecord,
  places: readonly number[],
  reopen: (assetIds: readonly string[]) => Promise<Intake | null>,
  ends: Ends,
) {
  const assetIds = places.flatMap((place) => record.now.videos[place]?.assetId ?? []);
  const { archive, session } = record;
  record.count('copying', { done: 0, total: places.length });
  const outcome = await startImport(archive, () => reopen(assetIds), session?.id, settleIn(record, places)).catch(
    () => false as const,
  );
  if (outcome !== 'started') {
    places.forEach((place) => record.fail(place, 'lost'));
    return false;
  }
  followCopies(record, places, ends);
  return true;
}
