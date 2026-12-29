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

/** A record's words are keys, so they follow the language of the moment. */
function say(t: TFunction, words: Words): string {
  return t(`${words.namespace}:${words.key}`, words.params ?? {}) as string;
}

function sayPart(t: TFunction, part: StatusPart): string {
  switch (part.kind) {
    case 'words':
      return say(t, part.words);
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

export function createTaskWords(t: TFunction) {
  const status = (record: TaskRecord) =>
    taskStatusParts(record)
      .map((part) => sayPart(t, part))
      .join(' · ');
  return {
    say: (words: Words) => say(t, words),
    title: (record: TaskRecord) => say(t, record.title),
    status,
    /** The one number of a page: a count, a percent or a place in line. */
    number: (record: TaskRecord): string | undefined => {
      const part = taskStatusParts(record).find(({ kind }) => kind === 'number' || kind === 'ahead');
      return part ? sayPart(t, part) : undefined;
    },
    capability: (record: TaskRecord) => sayCapability(t, taskCapability(record)),
    action: (record: TaskRecord, action: TaskActionName) => sayAction(t, record, action),
  };
}

export type TaskWords = ReturnType<typeof createTaskWords>;

export function useTaskWords(): TaskWords {
  const { t } = useTranslation('common');
  return useMemo(() => createTaskWords(t), [t]);
}
