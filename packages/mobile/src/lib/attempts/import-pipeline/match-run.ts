import type { Archive } from '../archive';
import { loadMatchInputs, matchClips, type MatchInputReaders } from '../match-inputs';
import { wallSnapshot } from '../match-wall';
import { readClips } from '../review-groups';
import type { ReviewClip } from '../review';
import type { ReviewSession } from '../review-session';
import { backfillWallHistory } from '../wall-backfill';
import { bridgeFor } from './bridge';
import { unmatched, type RunMatch } from './state';

/** A read that fails is tried again after each of these. Then the run waits for the signal, or for the app. */
export const matchRetryMs = [1_000, 3_000, 10_000] as const;
/** What the wall showed helps, and nobody waits longer for it. */
const wallWaitMs = 8_000;

export type MatchPorts = {
  isOffline: () => boolean;
  /** Null when this phone has no logbook of its own. */
  readLocalTicks: (archive: Archive) => ReturnType<MatchInputReaders['readLocalTicks']>;
  readSessionLogNames: (archive: Archive, sessionId: string) => ReturnType<MatchInputReaders['readSessionLogNames']>;
};
type Matching = {
  archive: Archive;
  ports: MatchPorts;
  /** The videos of this run. The others in review are matched too, because one log can be about both. */
  ids: ReadonlySet<string>;
  session?: ReviewSession;
  isWanted: () => boolean;
};

const pause = (delayMs: number) => new Promise<void>((resolve) => setTimeout(resolve, delayMs));

function readersFor(archive: Archive, ports: MatchPorts, clips: readonly ReviewClip[], session?: ReviewSession) {
  const bridge = bridgeFor(archive);
  return {
    userId: archive.owner,
    isCurrent: () => archive.current(),
    offline: ports.isOffline(),
    filmedAt: clips.flatMap(({ filmedMs }) => filmedMs ?? []),
    session,
    readLocalTicks: () => ports.readLocalTicks(archive),
    // Without the app's own reader the phone's logbook decides alone.
    readFeedPages: async () => bridge?.readFeedPages(),
    readFiledOutcomes: () => archive.filedOutcomes(),
    readSessionLogNames: bridge?.readSessionLogNames ?? ((id: string) => ports.readSessionLogNames(archive, id)),
    readKnownLogNames: bridge?.readKnownLogNames,
    readDisplays: wallSnapshot(archive).read,
    deletedTicks: bridge?.deletedTicks,
  } satisfies MatchInputReaders;
}

/** The logbook found the climb, it says what this take is, and nothing speaks against it. */
function divide(clips: readonly ReviewClip[], ids: ReadonlySet<string>, match: ReturnType<typeof matchClips>) {
  const sure = new Set<string>();
  const needLook = new Set<string>();
  for (const { clip, isReady, hint } of readClips(clips, match.matches, match.outcomes)) {
    if (ids.has(clip.id)) {
      (isReady && hint !== 'check' ? sure : needLook).add(clip.id);
    }
  }
  return { sure, needLook };
}

async function askWall(archive: Archive, isWanted: () => boolean) {
  const wall = bridgeFor(archive)?.wall;
  if (wall) {
    await Promise.race([backfillWallHistory(archive, wall, () => !isWanted()), pause(wallWaitMs)]);
  }
}

/**
 * Null when nobody wants it any more. A logbook that could not be read is not an empty one, so nothing is sure and
 * `isLogbookKnown` is false.
 */
export async function matchRun({ archive, ports, ids, session, isWanted }: Matching): Promise<RunMatch | null> {
  if (!ports.isOffline()) {
    await askWall(archive, isWanted);
  }
  for (let attempt = 0; isWanted(); attempt += 1) {
    const clips = await archive.reviewClips().catch(() => null);
    const inputs = clips && isWanted() ? await loadMatchInputs(readersFor(archive, ports, clips, session)) : null;
    if (!isWanted()) {
      break;
    }
    const isKnown = inputs !== null && inputs.since !== Infinity && !inputs.failed?.length;
    if (!isKnown && attempt < matchRetryMs.length) {
      await pause(matchRetryMs[attempt]);
      continue;
    }
    if (!clips || !inputs) {
      return unmatched({ isLogbookKnown: false, sure: new Set(), needLook: ids });
    }
    const match = matchClips(inputs, clips);
    const { sure, needLook } = divide(clips, ids, match);
    return isKnown
      ? { ...match, isLogbookKnown: true, sure, needLook }
      : { ...match, isLogbookKnown: false, sure: new Set(), needLook: new Set([...sure, ...needLook]) };
  }
  return null;
}
