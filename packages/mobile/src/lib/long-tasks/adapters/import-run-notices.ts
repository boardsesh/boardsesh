import type { TaskRecord } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { AppState } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import { endingScan } from '../../attempts/ending-scan-engine';
import { importPipeline } from '../../attempts/import-pipeline/pipeline';
import { mayShowNotices, showImportDoneNotice } from '../../../notifications/import-done-notice';
import { speakForScan } from '../../../notifications/scan-done-notice';
import { connectEndNotices, type EndNoticesIO } from '../end-notices';
import { longTasks } from '../registry';
import { importStep, runTaskId } from './import-run-record';
import { importRunWords } from './import-run-words';
import { isScanOfRun } from './run-owned-work';
import { videoImportWords } from './video-import-words';

type ToldStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;
const KEY = 'told';

/** The last import they were told about. There is one at a time, and it can go on after a restart. */
export function lastTold(
  open: () => ToldStorage = () => createMMKV({ id: 'boardsesh-import-notice-v1' }),
): EndNoticesIO['told'] {
  let last: string | null = null;
  return {
    has: (id) => {
      try {
        return (last ??= open().getString(KEY) ?? null) === id;
      } catch {
        return false;
      }
    },
    add: (id) => {
      last = id;
      try {
        open().set(KEY, id);
      } catch {
        // Good for as long as the app runs.
      }
    },
  };
}

/** The title of the row, and why when it failed. Null for words that this version doesn't have. */
export function importNoticeWords(t: TFunction<'video'>, { title, state }: TaskRecord) {
  const say = (words: TaskRecord['title']) => importRunWords(t, words) ?? videoImportWords(t, words);
  const said = say(title);
  const body = state.is === 'failed' ? say(state.reason) : null;
  return said === null ? null : { title: said, ...(body !== null && { body }) };
}

/** Says once per import that it is over or needs them, when they are not in the app. `t`: in the language of now. */
export function connectImportNotices(t: () => TFunction<'video'>): () => void {
  const notices = connectEndNotices({
    kind: 'video-import',
    tasks: longTasks,
    isAway: () => AppState.currentState === 'background',
    mayShow: mayShowNotices,
    show: async (record) => {
      const words = importNoticeWords(t(), record);
      return words !== null && showImportDoneNotice(words, importStep(record.state));
    },
    told: lastTold(),
  });
  const leaveScan = speakForScan(() => {
    const { run: scan } = endingScan.state();
    const run = importPipeline.snapshot();
    // Not only while the import is at that step: it can be past it already when the check says that it is done.
    return scan && run && isScanOfRun(scan) ? notices.settled(runTaskId(run)) : null;
  });
  return () => {
    leaveScan();
    notices.leave();
  };
}
