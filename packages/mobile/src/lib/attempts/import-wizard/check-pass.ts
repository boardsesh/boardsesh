import { newPass } from '../check-questions/queue';
import type { CheckCard, CheckPass, CheckQueue, CheckWrite } from '../check-questions/types';
import type { ReviewClip } from '../review';

/** A video whose file is gone has no question. All there is to say is whether it can go. */
export type GoneCard = { id: string; type: 'gone'; videoIds: readonly string[] };
export type WizardCard = CheckCard | GoneCard;
export const isGoneCard = (card: WizardCard): card is GoneCard => card.type === 'gone';

/** A second tap of a double tap was never meant for the next card. */
export const doubleTapMs = 400;

/**
 * The cards of this visit. `scope` is null for everything that waits. One card can be about a video of the visit and
 * about others too, and is asked for all of them.
 */
export function cardsFor(
  queue: Pick<CheckQueue, 'cards' | 'unasked'>,
  videos: readonly ReviewClip[],
  scope: ReadonlySet<string> | null,
): WizardCard[] {
  const isMine = (id: string) => scope === null || scope.has(id);
  const gone = new Set(videos.filter(({ missing }) => missing).map(({ id }) => id));
  return [
    ...queue.cards.filter(({ videoIds }) => videoIds.some(isMine)),
    ...queue.unasked
      .filter((id) => isMine(id) && gone.has(id))
      .map((id): GoneCard => ({ id: `gone:${id}`, type: 'gone', videoIds: [id] })),
  ];
}

export const videosIn = (cards: readonly WizardCard[]) => new Set(cards.flatMap(({ videoIds }) => videoIds)).size;

/** Skipped without a question. */
export const skipVideo = (pass: CheckPass, id: string): CheckPass => ({
  ...pass,
  skipped: new Set([...pass.skipped, id]),
});

/** "Check N more videos": what they skipped is asked again. What they answered or left out is not. */
export const askAgain = ({ answered, leftOut }: CheckPass): CheckPass => ({ ...newPass, answered, leftOut });

/** What `archive.updateReview` takes for a write. Null for one that changes nothing on the video itself. */
export function patchFor(write: CheckWrite): Partial<Pick<ReviewClip, 'project' | 'outcome'>> | null {
  switch (write.kind) {
    case 'set-climb':
      return { project: write.project };
    case 'set-outcome':
      return { project: write.project, outcome: write.outcome };
    case 'split':
    case 'remember':
    case 'leave-out':
    case 'pick-climb':
    case 'skip':
      return null;
    default: {
      const unknown: never = write;
      return unknown;
    }
  }
}

/**
 * Answered videos that no run files: one that waited since an earlier import. Everything that was sure before the
 * answer stays where it is, because nobody asked for it.
 */
export function leftToFile(before: readonly string[], after: readonly string[], ofRun: ReadonlySet<string>) {
  const known = new Set(before);
  return after.filter((id) => !known.has(id) && !ofRun.has(id));
}
