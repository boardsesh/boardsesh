import { scanRun, type ScanEnd } from '../../attempts/scan-run';
import { scanWork } from '../../background-work/shared-work';
import { endingScanWords } from '../adapters/ending-scan-words';
import type { BackgroundKind, Message } from './types';

/**
 * The check of how videos end in the background, iPhone only. Only a tap ever starts one, so it needs no `asked`. A
 * check that stops, for heat, Vision or the climber, ends its place on the card: nothing would move on it.
 */
export const endingScanKind = (notify: (end: ScanEnd) => ReturnType<Message>): BackgroundKind => ({
  kind: 'ending-scan',
  work: scanWork,
  words: endingScanWords,
  notices: (say) =>
    scanRun.onEnded((end) => {
      // Only once it went through every video and could read one.
      if (end.finished && end.checked > 0) {
        say(() => notify(end));
      }
    }),
});
