import { taskActionObject, type TaskRecord } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { TaskWords } from '../../../components/task-progress/task-words';
import type { EndedTaskWords } from '../../../notifications/ended-task-notice';
import type { EndedNotice } from './ended-notices';

/** One task posts several videos, and its title counts them. Of everything else a task is one. */
const amountOf = ({ kind, title }: TaskRecord) =>
  taskActionObject(kind) === 'posting' ? Number(title.params?.count ?? 1) || 1 : 1;

/** Under what ended: the row's own result or reason, or else which one it was. Of several, which ones. */
function bodyOf(words: TaskWords, records: readonly TaskRecord[]): string {
  const [first] = records;
  if (records.length === 1 && first?.state.is === 'failed') {
    return words.say(first.state.reason);
  }
  if (records.length === 1 && first?.state.is === 'done' && first.state.result) {
    return words.say(first.state.result);
  }
  return [...new Set(records.map(words.title))].join(' · ');
}

/** What the message says. Null without a task in it. */
export function noticeWords(
  t: TFunction<'common'>,
  words: TaskWords,
  { how, records }: EndedNotice,
): EndedTaskWords | null {
  const [first] = records;
  if (!first) {
    return null;
  }
  const object = taskActionObject(first.kind);
  const count = records.reduce((sum, record) => sum + amountOf(record), 0);
  const title =
    how === 'success'
      ? t(`mobile.longTasks.notice.done.${object}`, { count })
      : t(`mobile.longTasks.notice.failed.${object}`, { count });
  return { title, body: bodyOf(words, records), channel: t('mobile.longTasks.notice.channel') };
}
