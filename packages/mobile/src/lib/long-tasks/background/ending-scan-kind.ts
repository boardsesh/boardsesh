import { movesByItself } from '@boardsesh/long-tasks';
import { scanRun, type ScanEnd } from '../../attempts/scan-run';
import { scanWork } from '../../background-work/shared-work';
import { endingScanWords } from '../adapters/ending-scan-words';
import { followScan } from './follow-scan';
import type { BackgroundKind, Message } from './types';

/**
 * The check of how videos end in the background, iPhone only. Every check starts with a tap, or goes on in front after
 * one. An import that goes on with its check by itself has no place on the card, so leaving the app pauses it. A check that stops, for heat, Vision or the climber, ends its place on the card: nothing would move on it.
 */
export function endingScanKind(notify: (end: ScanEnd) => ReturnType<Message>): BackgroundKind {
  const { fraction, onStarted, subscribe } = followScan({ scan: scanRun, card: scanWork });
  return {
    kind: 'ending-scan',
    work: scanWork,
    words: endingScanWords,
    button: (tCommon, action) => (action === 'pause' ? tCommon('mobile.longTasks.actions.pause.check') : null),
    asked: onStarted,
    isMoving: ({ state }) => {
      const scan = scanRun.now();
      return scan !== null && !scan.isByItself && movesByItself(state);
    },
    fraction,
    changes: [subscribe],
    notices: (say) =>
      scanRun.onEnded((end) => {
        // Only once it went through every video and could read one.
        if (end.finished && end.checked > 0) {
          say(() => notify(end));
        }
      }),
  };
}
