import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  taskActionObject,
  taskCapability,
  taskStatusParts,
  type StatusPart,
  type TaskActionName,
  type TaskCapability,
  type TaskRecord,
  type Words,
} from '@boardsesh/long-tasks';
import { boardDownloadWords } from '../../lib/long-tasks/adapters/board-download-words';
import { cloudDownloadWords } from '../../lib/long-tasks/adapters/cloud-download-words';
import { endingScanWords } from '../../lib/long-tasks/adapters/ending-scan-words';
import { screenTaskWords } from '../../lib/long-tasks/adapters/screen-task-words';
import { serverJobWords } from '../../lib/long-tasks/adapters/server-job-words';
import { videoImportWords } from '../../lib/long-tasks/adapters/video-import-words';
import { videoPostWords } from '../../lib/long-tasks/adapters/video-post-words';

/**
 * A record's words are keys, so they follow the language of the moment. The adapters' own are read by their literal
 * `t('…')` calls (`adapters/*-words.ts`); any other by namespace and key.
 */
function sayVideo(t: TFunction<'video'>, words: Words): string | null {
  return (
    videoPostWords(t, words) ?? endingScanWords(t, words) ?? videoImportWords(t, words) ?? cloudDownloadWords(t, words)
  );
}

function say(t: TFunction, words: Words, tVideo?: TFunction<'video'>): string {
  const own =
    tVideo && words.namespace === 'video'
      ? sayVideo(tVideo, words)
      : (serverJobWords(t as unknown as TFunction<['common', 'settings', 'boards']>, words) ??
        boardDownloadWords(t as unknown as TFunction<['video', 'common', 'boards']>, words));
  const onScreen = own ?? screenTaskWords(t as unknown as TFunction<['common', 'settings', 'boards', 'video']>, words);
  return onScreen ?? (t(`${words.namespace}:${words.key}`, words.params ?? {}) as string);
}

function sayPart(t: TFunction, part: StatusPart, tVideo?: TFunction<'video'>): string {
  switch (part.kind) {
    case 'words':
      return say(t, part.words, tVideo);
    case 'ahead':
      return t('mobile.longTasks.status.ahead', { count: part.count });
    case 'number':
      return part.number.kind === 'count'
        ? t('mobile.longTasks.status.count', { done: part.number.done, total: part.number.total })
        : t('mobile.longTasks.status.percent', { percent: part.number.percent });
    case 'copy':
      return t(`mobile.longTasks.status.${part.copy}`);
  }
}

function sayCapability(t: TFunction, capability: TaskCapability): string {
  return t(`mobile.longTasks.capability.${capability}`);
}

function sayAction(t: TFunction, record: TaskRecord, action: TaskActionName): string {
  if (action === 'retry' || action === 'clear') {
    return t(`mobile.longTasks.actions.${action}`);
  }
  return t(`mobile.longTasks.actions.${action}.${taskActionObject(record.kind)}`);
}

export function createTaskWords(t: TFunction, tVideo?: TFunction<'video'>) {
  const status = (record: TaskRecord) =>
    taskStatusParts(record)
      .map((part) => sayPart(t, part, tVideo))
      .join(' · ');
  return {
    say: (words: Words) => say(t, words, tVideo),
    title: (record: TaskRecord) => say(t, record.title, tVideo),
    status,
    /** The one number of a page: a count, a percent or a place in line. */
    number: (record: TaskRecord): string | undefined => {
      const part = taskStatusParts(record).find(({ kind }) => kind === 'number' || kind === 'ahead');
      return part ? sayPart(t, part, tVideo) : undefined;
    },
    capability: (record: TaskRecord) => sayCapability(t, taskCapability(record)),
    action: (record: TaskRecord, action: TaskActionName) => sayAction(t, record, action),
  };
}

export type TaskWords = ReturnType<typeof createTaskWords>;

export function useTaskWords(): TaskWords {
  const { t } = useTranslation('common');
  const { t: tVideo } = useTranslation('video');
  return useMemo(() => createTaskWords(t, tVideo), [t, tVideo]);
}
