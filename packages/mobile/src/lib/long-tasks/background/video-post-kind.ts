import { hasEnded } from '@boardsesh/long-tasks';
import { postingWork } from '../../background-work/shared-work';
import { cardFraction, isStill, tallyTransfer, type PostedNotice } from '../../video-post/background-card';
import { onClimberAsked } from '../../video-post/climber-asked';
import { cutDone, cutWaitsForApp, subscribeCutDone, subscribeCutting } from '../../video-post/cutting';
import { postingPause } from '../../video-post/posting-pause';
import { postingRun } from '../../video-post/use-posting-now';
import { videoPosts } from '../../video-post/video-posts';
import { videoPostWords } from '../adapters/video-post-words';
import { followPostedRuns } from './posted-notices';
import type { BackgroundKind, Message } from './types';

/** Posting videos in the background. `notify` tells the phone how a run ended. */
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
      (postingPause.isOn() ? postingPause.isFinishingCopy() : !isStill(postingRun.now(), cutWaitsForApp())),
    // The row counts what is up. Making a copy can take minutes in which that stands still.
    fraction: () => {
      const now = postingRun.now();
      return now ? cardFraction(now, cutDone()) : 0;
    },
    changes: [postingRun.subscribe, subscribeCutDone, subscribeCutting, postingPause.subscribe],
    transfer: () => tally.look(videoPosts.getState().posts, (postingRun.now()?.preparing ?? 0) > 0),
    onBegin: () => {
      tally.reset();
      failedAtBegin = postingRun.now()?.failed ?? 0;
    },
    // One that failed before this card is no failure of it. False after a pause too, with videos left: Android's
    // notification goes without a word either way, and an iPhone has no pause for posts.
    hasSucceeded: () => {
      const now = postingRun.now();
      return now === null || (now.onTheirWay === 0 && now.failed <= failedAtBegin);
    },
    notices: (say) => followPostedRuns(postingRun, (notice) => say(() => notify(notice))),
  };
}
