import {
  aggregateCard,
  cardActionOf,
  progressNumber,
  type CardAggregate,
  type TaskActions,
  type TaskRecord,
} from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { CardFace } from '../../background-work/share-work';
import type { BackgroundKind } from './types';

/** The app's own links, as in `YOUR_VIDEOS_URL`. */
const SCHEME = 'com.boardsesh.app://';

/** Where a tap on the card leads: the screen of the task it names. */
export function taskUrl({ path, params = {} }: TaskRecord['home']): string {
  const query = Object.entries(params)
    .map(([name, param]) => `${encodeURIComponent(name)}=${encodeURIComponent(param)}`)
    .join('&');
  return `${SCHEME}${path.replace(/^\/+/, '')}${query && `?${query}`}`;
}

// The words come from `BackgroundPolicy`, so the orphan check cannot follow them here.
// i18n-keep common:backgroundWork.andMore_one
// i18n-keep common:backgroundWork.andMore_other
// i18n-keep common:backgroundWork.count
// i18n-keep common:backgroundWork.percent
// i18n-keep common:backgroundWork.signal
// i18n-keep common:backgroundWork.pausePosting
// i18n-keep common:backgroundWork.pauseCheck
// i18n-keep common:backgroundWork.pauseAll
// i18n-keep common:backgroundWork.stopAll
export type Translate = { t: TFunction<'video'>; tCommon: TFunction<'common'> };

/** "Posting 3 videos and 2 more" */
function titleOf({ t, tCommon }: Translate, words: BackgroundKind['words'], lead: TaskRecord, count: number) {
  const title = words(t, lead.title) ?? tCommon('backgroundWork.channel');
  return count === 0 ? title : tCommon('backgroundWork.andMore', { title, count });
}

/** The one number of the task the card names, or what it waits for. Never empty: iOS wants a line there. */
function lineOf({ t, tCommon }: Translate, { words, line }: BackgroundKind, lead: TaskRecord): string {
  const said = line?.(t);
  if (said) {
    return said;
  }
  if (lead.state.is === 'waiting' && lead.state.reason === 'signal') {
    return tCommon('backgroundWork.signal');
  }
  const number = progressNumber(lead.progress, lead.state);
  switch (number.kind) {
    case 'count':
      return tCommon('backgroundWork.count', { done: number.done, total: number.total });
    case 'percent':
      return tCommon('backgroundWork.percent', { percent: number.percent });
    case 'none':
      return (lead.subtitle && words(t, lead.subtitle)) || tCommon('backgroundWork.channel');
  }
}

type OnCard = { readonly record: TaskRecord; readonly kind: BackgroundKind };

/**
 * One button for the whole card, only where every task on it does the same with it: all pause, or all stop with
 * nothing lost. So a tap does to each of them what the label says.
 */
function buttonOf(entries: readonly OnCard[], actionsOf: TaskCardIO['tasks']['actions'], { tCommon }: Translate) {
  const [action = null, ...others] = new Set(entries.map(({ record }) => cardActionOf(record, actionsOf(record.id))));
  const labels = action === null ? [] : [...new Set(entries.map(({ kind }) => kind.button(tCommon, action)))];
  const [first = null] = labels;
  if (action === null || others.length > 0 || first === null || labels.includes(null)) {
    return null;
  }
  const all = () => (action === 'pause' ? tCommon('backgroundWork.pauseAll') : tCommon('backgroundWork.stopAll'));
  return { kind: action, label: labels.length === 1 ? first : all() };
}

export type TaskCardIO = {
  /** The tasks on the card now, each with its kind. */
  onCard: () => readonly OnCard[];
  tasks: {
    readonly tickedAt: (id: string) => number | undefined;
    readonly actions: (id: string) => TaskActions;
  };
  translate: () => Translate;
  now: () => number;
};

/** What the one system card says, worked out from the registry's records. */
export function createTaskCard({ onCard, tasks, translate, now }: TaskCardIO) {
  let aggregate: CardAggregate | null = null;
  let last: CardFace | null = null;
  return {
    /** A new card: how far the last one was says nothing about it. */
    reset(): void {
      aggregate = null;
      last = null;
    },
    /** Null while there was never a task on this card. With the last one gone it keeps what it said. */
    face(): CardFace | null {
      const entries = onCard();
      const kinds = new Map(entries.map(({ record, kind }) => [record.id, kind]));
      const records = entries.map(({ record, kind }): TaskRecord =>
        kind.fraction ? { ...record, progress: { type: 'fraction', fraction: kind.fraction() } } : record,
      );
      const next = aggregateCard(records, aggregate, {
        now: now(),
        tickedAt: ({ id, updatedAt }) => tasks.tickedAt(id) ?? updatedAt,
      });
      const lead = entries.find(({ record }) => record.id === next.lead?.id)?.record;
      const kind = lead && kinds.get(lead.id);
      if (!lead || !kind) {
        return last;
      }
      aggregate = next;
      const say = translate();
      last = {
        title: titleOf(say, kind.words, lead, next.othersCount),
        subtitle: lineOf(say, kind, lead),
        fraction: next.fraction,
        tapUrl: taskUrl(lead.home),
        action: buttonOf(entries, tasks.actions, say),
      };
      return last;
    },
  };
}
export type TaskCard = ReturnType<typeof createTaskCard>;
