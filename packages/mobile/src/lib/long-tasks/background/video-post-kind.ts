import { hasEnded } from '@boardsesh/long-tasks';
import { postingWork } from '../../background-work/shared-work';
import { cardRun } from '../../video-post/card-run';
import { cardFraction, isStill, tallyTransfer, type PostedNotice } from '../../video-post/background-card';
import { onClimberAsked } from '../../video-post/climber-asked';
import { cutDone, cutWaitsForApp, subscribeCutDone, subscribeCutting } from '../../video-post/cutting';
import { postingPause } from '../../video-post/posting-pause';
import { postingRun } from '../../video-post/use-posting-now';
import { postingPhone } from '../adapters/video-post';
import { postingRecord } from '../adapters/video-post-record';
import { videoPostWords } from '../adapters/video-post-words';
import { followPostedRuns } from './posted-notices';
import type { BackgroundKind, Message } from './types';

/**
 * Posting videos in the background. `notify` tells the phone how a run ended: all of it, so also the videos that went
 * up without the card. The rest is only about the videos that need the app (`card-run.ts`).
 */
export function videoPostKind(notify: (notice: PostedNotice) => ReturnType<Message>): BackgroundKind {
  const tally = tallyTransfer();
  let failedAtBegin = 0;
  return {
    kind: 'video-post',
    work: postingWork,
    words: videoPostWords,
    // A stop takes the videos back, so there is only a pause.
    button: (tCommon, action) => (action === 'pause' ? tCommon('mobile.longTasks.actions.pause.posting') : null),
    // Paused, and still here: the copy that was being made is all that goes on.
    line: (t) => (postingPause.isOn() ? t('sent.preparingAway') : null),
    // A tap on Post or Try again also ends a pause: a new video would wait behind the paused ones.
    asked: (listener) =>
      onClimberAsked(() => {
        postingPause.lift();
        listener();
      }),
    onReturn: postingPause.lift,
    // Not from the state: one video can wait for an answer while another goes up.
    isMoving: ({ state }) =>
      !hasEnded(state) &&
      (postingPause.isOn() ? postingPause.isFinishingCopy() : !isStill(cardRun.now(), cutWaitsForApp())),
    forCard(record) {
      const now = cardRun.now();
      const { id, owner, updatedAt } = record;
      const every = postingRun.now();
      return now === null || (now.total === every?.total && now.onTheirWay === every.onTheirWay)
        ? record
        : postingRecord(now, cardRun.views(), postingPhone(), { id, owner, before: record, at: updatedAt }).record;
    },
    // The row counts what is up. Making a copy can take minutes in which that stands still.
    fraction: () => {
      const now = cardRun.now();
      return now ? cardFraction(now, cutDone()) : 0;
    },
    changes: [cardRun.subscribe, subscribeCutDone, subscribeCutting, postingPause.subscribe],
    transfer: () => tally.look(cardRun.uploads(), (cardRun.now()?.preparing ?? 0) > 0),
    onBegin: () => {
      tally.reset();
      failedAtBegin = cardRun.now()?.failed ?? 0;
    },
    // One that failed before this card is no failure of it. False after a pause too, with videos left: Android's
    // notification goes without a word either way, and an iPhone has no pause for posts.
    hasSucceeded: () => {
      const now = cardRun.now();
      return now === null || (now.onTheirWay === 0 && now.failed <= failedAtBegin);
    },
    notices: (say) => followPostedRuns(postingRun, (notice) => say(() => notify(notice))),
  };
}
