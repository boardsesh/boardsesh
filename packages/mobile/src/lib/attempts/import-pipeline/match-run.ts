import type { Archive } from '../archive';
import { loadMatchInputs, matchClips, type MatchInputReaders } from '../match-inputs';
import { wallSnapshot } from '../match-wall';
import type { ReviewClip } from '../review';
import type { ReviewSession } from '../review-session';
import { backfillWallHistory } from '../wall-backfill';
import { bridgeFor, type PipelineBridge } from './bridge';
import { judgeWith, type Judge } from './judge';
import { unmatched, type ImportRun, type RunMatch } from './state';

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

function readersFor(
  { archive, ports, session }: Matching,
  bridge: PipelineBridge | null,
  clips: readonly ReviewClip[],
) {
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

type Found = Pick<ImportRun, 'isReduced' | 'isOffline'> &
  /** `judge` says what is sure, and only comes with a logbook that is known. Until then the matches are for showing. */
  ({ judge: Judge; match: null } | { judge: null; match: RunMatch });

async function askWall(archive: Archive, isWanted: () => boolean) {
  const wall = bridgeFor(archive)?.wall;
  if (wall) {
    await Promise.race([backfillWallHistory(archive, wall, () => !isWanted()), pause(wallWaitMs)]);
  }
}

/**
 * Null when nobody wants it any more. A logbook that could not be read is not an empty one, so nothing is sure and
 * `isLogbookKnown` is false. The same without the app's providers (`isReduced`): they know which logs are being
 * deleted, and read the newest ones. And the same offline (`isOffline`), where only the server knows what changed on
 * another device.
 */
export async function matchRun(matching: Matching): Promise<Found | null> {
  const { archive, ports, ids, isWanted } = matching;
  if (!ports.isOffline()) {
    await askWall(archive, isWanted);
  }
  for (let attempt = 0; isWanted(); attempt += 1) {
    const clips = await archive.reviewClips().catch(() => null);
    const bridge = bridgeFor(archive);
    const isReduced = bridge === null;
    const isOffline = ports.isOffline();
    const inputs = clips && isWanted() ? await loadMatchInputs(readersFor(matching, bridge, clips)) : null;
    if (!isWanted()) {
      break;
    }
    const isKnown = !isReduced && !isOffline && inputs !== null && inputs.since !== Infinity && !inputs.failed?.length;
    // Trying again brings neither the providers nor the signal. The run hears it when they are here.
    if (!isKnown && !isReduced && !isOffline && attempt < matchRetryMs.length) {
      await pause(matchRetryMs[attempt]);
      continue;
    }
    if (isKnown && inputs) {
      return { judge: judgeWith(inputs), match: null, isReduced, isOffline };
    }
    const inReview = clips ? clips.flatMap(({ id }) => (ids.has(id) ? [id] : [])) : ids;
    const unknown = unmatched({ isLogbookKnown: false, sure: new Set(), needLook: new Set(inReview) });
    const match = clips && inputs ? { ...unknown, ...matchClips(inputs, clips) } : unknown;
    return { judge: null, match, isReduced, isOffline };
  }
  return null;
}
