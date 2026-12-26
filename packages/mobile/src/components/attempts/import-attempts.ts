import type { LinkAnswer, LinkQuestion } from '../../lib/attempts/link-picked';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { saveTake } from './attempt-import';
import type { ImportWay } from './import-way';
import { openBatch, openIntake } from './open-intake';

/** They all go on one climb, so nobody picks a whole trip here. */
const most = 10;

type Destination = Pick<Archive, 'key' | 'links' | 'current' | 'importVideo' | 'finishReview' | 'reviewClips'>;
type Options = { way: ImportWay; ask: (question: LinkQuestion) => Promise<LinkAnswer> };

export type Imported = {
  saved: number;
  /** Without the ones that were on a climb already. */
  total: number;
  repeats: number;
  /** Copied, although the climber expected them to stay in their photos. */
  copied: number;
};

/** On the climb the climber is looking at. The ones already on a climb stay where they are. */
async function putOnClimb(
  archive: Destination,
  project: AttemptProject,
  { landed, repeats }: { landed: readonly string[]; repeats: readonly string[] },
) {
  const inReview = repeats.length ? new Set((await archive.reviewClips()).map(({ id }) => id)) : null;
  const ids = [...landed, ...repeats.filter((id) => inReview?.has(id))];
  if (ids.length) {
    await archive.finishReview(ids, new Map(ids.map((id) => [id, { project, outcome: 'try' }])));
  }
  return ids.length;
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
  try {
    const placed = linked ? await putOnClimb(archive, target, linked) : 0;
    const known = linked ? linked.landed.length + linked.repeats.length : 0;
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
          await saveTake(archive, target, uri);
          copied += 1;
        } finally {
          intake.discard(uri);
        }
      } catch {
        // One unreadable file need not stop the next. The camera-roll originals stay in place.
      }
    }
    const isTold = way.kind === 'copy' ? way.reason !== undefined : intake.copyReason !== undefined;
    return {
      saved: placed + copied,
      total: placed + items.length,
      repeats: known - placed,
      copied: isTold ? copied : 0,
    };
  } finally {
    intake.release();
  }
}
