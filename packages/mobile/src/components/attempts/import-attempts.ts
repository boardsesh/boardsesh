import type { LinkAnswer, LinkQuestion } from '../../lib/attempts/link-picked';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { saveTake } from './attempt-import';
import type { ImportWay } from './import-way';
import { openBatch, openIntake } from './open-intake';

/** They all go on one climb, so nobody picks a whole trip here. */
const most = 10;

type Destination = Pick<
  Archive,
  'key' | 'links' | 'current' | 'run' | 'catalog' | 'importVideo' | 'findRecording' | 'finishReview' | 'reviewClips'
>;
type Options = { way: ImportWay; ask: (question: LinkQuestion) => Promise<LinkAnswer> };

export type Imported = {
  saved: number;
  /** Without the ones that were on a climb already. */
  total: number;
  /** On this climb already. */
  repeats: number;
  /** One of those belongs to another log, or to none, while the climber came from a log. */
  isOnOtherLog: boolean;
  /** The climbs that the others are on, one for each video. They stay there. */
  elsewhere: readonly string[];
  /** Every one of those can be moved. A posted one has to stay. */
  canMove: boolean;
  /** Copied, although the climber expected them to stay in their photos. */
  copied: number;
};

/** On the climb the climber is looking at. The ones already on a climb stay where they are. */
async function putOnClimb(
  archive: Destination,
  project: AttemptProject,
  landed: readonly string[],
  known: Iterable<string>,
) {
  const repeats = [...new Set(known)];
  const inReview = new Map(repeats.length ? (await archive.reviewClips()).map((clip) => [clip.id, clip.outcome]) : []);
  const ids = [...landed, ...repeats.filter((id) => inReview.has(id))];
  if (ids.length) {
    // What they said about one in the review still counts.
    const accepted = ids.map((id) => [id, { project, outcome: inReview.get(id) ?? 'try' }] as const);
    await archive.finishReview(ids, new Map(accepted));
  }
  const filed = repeats.filter((id) => !inReview.has(id));
  const clips = filed.length ? await archive.run(() => archive.catalog.byIds(filed)) : [];
  const isOther = ({ boardName, climbUuid }: AttemptProject) =>
    boardName !== project.boardName || climbUuid !== project.climbUuid;
  const others = clips.filter(isOther);
  return {
    placed: ids.length,
    here: filed.length - others.length,
    isOnOtherLog:
      project.tickUuid !== null && clips.some((clip) => !isOther(clip) && clip.tickUuid !== project.tickUuid),
    elsewhere: others.map(({ climbName }) => climbName),
    canMove: others.every(({ postId }) => postId === null),
  };
}

/** Null when they went back. */
export async function importAttempts(
  archive: Destination,
  project: AttemptProject,
  { way, ask }: Options,
): Promise<Imported | null> {
  const wanted = () => archive.current();
  // An earlier pick that Android brings back was made for a review, not for this climb.
  const intake = await (way.kind === 'copy'
    ? openBatch(wanted, most)
    : openIntake({ archive, way, wanted, ask, limit: most, recovers: false }));
  if (!intake) {
    return null;
  }
  // A camera-roll video can be years older than the active board session.
  const target = project.tickUuid ? project : { ...project, sessionId: null };
  const { linked, items } = intake;
  const isExpectingLinks = way.kind !== 'copy' || way.reason !== undefined;
  try {
    // They need no waiting, so they are there before the first copy.
    const links = await putOnClimb(archive, target, linked?.landed ?? [], linked?.repeats ?? []);
    const known: string[] = [];
    let copied = 0;
    for (const [index, { problem }] of items.entries()) {
      if (!archive.current()) {
        break;
      }
      if (problem) {
        continue;
      }
      try {
        const { uri } = await intake.load(index);
        try {
          const onRepeat = isExpectingLinks ? (id: string) => void known.push(id) : undefined;
          copied += (await saveTake(archive, target, uri, { onRepeat })) ? 1 : 0;
        } finally {
          intake.discard(uri);
        }
      } catch {
        // One unreadable file need not stop the next. The camera-roll originals stay in place.
      }
    }
    const again = await putOnClimb(archive, target, [], known);
    const isTold = way.kind === 'copy' ? way.reason !== undefined : intake.copyReason !== undefined;
    return {
      saved: links.placed + copied + again.placed,
      total: links.placed + items.length - known.length + again.placed,
      repeats: links.here + again.here,
      isOnOtherLog: links.isOnOtherLog || again.isOnOtherLog,
      elsewhere: [...links.elsewhere, ...again.elsewhere],
      canMove: links.canMove && again.canMove,
      copied: isTold ? copied : 0,
    };
  } finally {
    intake.release();
  }
}
