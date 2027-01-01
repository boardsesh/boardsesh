import type { Archive } from '../archive';
import { scannable } from '../ending-scan-readings';
import { catchUp, fileSure, matchAgain, readOwed } from './auto-file';
import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { filedClips, readFilings } from './filings';
import { climbersWord } from './judge';
import type { PipelinePorts } from './ports';
import { writePreset } from './preset-write';
import type { RunRecord } from './run-record';
import { SendCheck } from './send-check';
import { idsOf, unmatched, type PipelineQuestion } from './state';
import { TurnCheck } from './turn-check';
import { rejudge, relook } from './verdict';

/** Says how the fetching goes, and asks about mobile data for as long as that is what holds it up. */
function showCloud(record: RunRecord, cloud: CloudWatch) {
  record.count('fetching-cloud', cloud.count());
  const held = record.isDataRefused ? 0 : cloud.heldForData();
  const { questions, phase } = record.now;
  const asked = questions.find(({ about }) => about === 'mobile-data')?.count ?? 0;
  // The question can only be put once the others have moved.
  if (phase === 'fetching-cloud' || held === asked) {
    return;
  }
  const others = questions.filter(({ about }) => about !== 'mobile-data');
  const question: PipelineQuestion[] = held ? [{ about: 'mobile-data', count: held }] : [];
  record.show({ questions: [...others, ...question] });
  record.endIfDone();
}

async function fetchFromCloud(
  record: RunRecord,
  ports: PipelinePorts,
  { landed, isOurs }: { landed: ReadonlySet<string>; isOurs: () => boolean },
) {
  const { archive } = record;
  // What this run filed already is still to be fetched.
  const saved = await archive.run(() => archive.catalog.byIds([...landed].filter((id) => record.isFiled(id))));
  const clips = [
    ...(await archive.reviewClips()),
    ...saved.map(({ id, link }) => ({ id, link, missing: link !== 'here' })),
  ];
  if (!isOurs()) {
    return;
  }
  const linked = clips.flatMap(({ id, link, missing }) => (link && !missing && landed.has(id) ? [id] : []));
  if (!linked.length) {
    return;
  }
  const cloud = (record.cloud ??= new CloudWatch(ports.cloud(archive), record.now.id, () => {
    if (record.cloud) {
      showCloud(record, record.cloud);
    }
  }));
  record.enter('fetching-cloud');
  await cloud.fetch(linked);
}

const onFound = (record: RunRecord, ports: PipelinePorts) => () => {
  if (!record.isRetired) {
    rejudge(record);
    record.endIfDone();
    // A video can be filed now, or another one in its place.
    void catchUp(record, ports);
  }
};

/** From here on no video is filed that can still turn out to have several tries. Not where the climber stopped the check. */
function expectTurns(record: RunRecord, ports: PipelinePorts) {
  const { check } = ports;
  if (check?.turns) {
    const { isInFront, subscribeFront } = ports;
    const app = { isInFront, subscribeFront, subscribeAway: check.subscribeAway, isLowPower: check.isLowPower };
    record.turns ??= new TurnCheck(record.archive, check.turns, app, onFound(record, ports));
    if (record.hasStoppedCheck) {
      record.turns.letGo();
    } else {
      record.turns.expect();
    }
  }
}

/** Hands the videos to the check of the endings, and waits for what an earlier one found. It never fails the match. */
async function prepareCheck(record: RunRecord, ports: PipelinePorts, isOurs: () => boolean): Promise<SendCheck | null> {
  if (!ports.check) {
    return null;
  }
  const climber = {
    takeTap: () => record.takeTap(),
    hasStopped: record.hasStoppedCheck,
    onStopped: (hasStopped: boolean) => record.stoppedCheck(hasStopped),
  };
  const check = (record.check ??= new SendCheck(record.archive, ports.check, ports, climber, onFound(record, ports)));
  if (!(await relook(record, isOurs))) {
    return null;
  }
  await check.prepare();
  return check;
}

/** Whether the check still has something to read of what this run filed. */
export async function hasUnchecked(archive: Archive, run: string) {
  const filings = await readFilings(archive, run);
  const clips = await filedClips(archive, run);
  return clips.some(({ clip }) => scannable(clip) && !filings.get(clip.id)?.isChecked);
}

/**
 * For a run that was done when the app ended, all but the check of what it had filed. It needs no logbook for that, and
 * nobody sees it (`engine.ts`): a doubt is kept with the video.
 */
export async function checkFiled(record: RunRecord, ports: PipelinePorts) {
  const check = await prepareCheck(record, ports, record.takeTurn()).catch(() => null);
  check?.letGo();
  await readOwed(record, ports);
}

/** `match` was made without something that is here by now. */
export function canKnowMore({ archive, now }: RunRecord, ports: PipelinePorts) {
  const { isReduced, isOffline } = now;
  const isHere = (!isReduced || bridgeFor(archive) !== null) && (!isOffline || !ports.match.isOffline());
  return (isReduced || isOffline) && isHere;
}

/** What a run does once nothing is copied any more. Called again whenever more came in or can be known. */
export async function finishRun(record: RunRecord, ports: PipelinePorts, from: 'cloud' | 'matching') {
  if (record.isRetired) {
    return;
  }
  const isOurs = record.takeTurn();
  record.isPassOwed = false;
  const { archive } = record;
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  // They picked a repeat for that climb too. One that is filed already is not in review, and stays as it is.
  const toSort = new Set([...landed, ...(record.now.preset ? idsOf(record.now.videos, 'repeat') : [])]);
  let check: SendCheck | null = null;
  try {
    if (landed.size && from === 'cloud') {
      await fetchFromCloud(record, ports, { landed, isOurs });
    }
    if (!isOurs()) {
      return;
    }
    if (toSort.size) {
      record.enter('matching');
      record.count('matching', { done: 0, total: toSort.size });
      // Nothing is filed by what was known before.
      record.judge = null;
      const { preset } = record.now;
      if (preset) {
        // Each got the climb as it came in. This writes it where that had failed.
        record.markPreset(await writePreset(archive, toSort, preset));
        record.judge = climbersWord;
      } else if (!(await matchAgain(record, ports, isOurs))) {
        return;
      }
      record.filings.tryAllAgain();
      expectTurns(record, ports);
      if (!record.now.preset) {
        // Once more when the archive could not be read. After that `readOwed` gets to it.
        const prepare = () => prepareCheck(record, ports, isOurs);
        check = await prepare()
          .catch(prepare)
          .catch(() => null);
      }
      // Never without what is known about them already: a reading can speak against the logbook.
      if (!isOurs() || !(await relook(record, isOurs))) {
        return;
      }
      if (record.judge) {
        await fileSure(record, ports, isOurs);
      }
      if (!isOurs()) {
        return;
      }
      record.count('matching', { done: toSort.size, total: toSort.size });
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    record.judge = null;
    const needLook = new Set([...toSort].filter((id) => !record.isFiled(id)));
    const match = unmatched({ isLogbookKnown: true, sure: new Set(), needLook });
    record.show({ match, isReduced: false, isOffline: false });
  }
  if (record.isPassOwed) {
    // Before it ends, so that nobody takes it for done.
    void finishRun(record, ports, 'cloud');
    return;
  }
  if (record.cloud) {
    showCloud(record, record.cloud);
  }
  if (check?.hasLeft()) {
    record.enter('checking');
    await check.follow();
    if (!isOurs()) {
      return;
    }
    if (record.hasStoppedCheck) {
      record.turns?.letGo();
    }
    // Whatever waited for a reading that didn't come.
    await catchUp(record, ports);
    if (!isOurs()) {
      return;
    }
  }
  // After the endings, because the system's card is only given right after a tap.
  if (toSort.size && record.turns?.hasLeft() && !record.hasStoppedCheck) {
    record.enter('checking');
    await record.turns.follow();
    if (!isOurs()) {
      return;
    }
    await catchUp(record, ports);
    if (!isOurs()) {
      return;
    }
  }
  check?.letGo();
  record.turns?.letGo();
  record.end();
  // An answer can have come while it matched.
  void catchUp(record, ports);
  if (landed.size && canKnowMore(record, ports)) {
    // What was missing came while this was being matched without it.
    void finishRun(record, ports, 'matching');
  }
}
