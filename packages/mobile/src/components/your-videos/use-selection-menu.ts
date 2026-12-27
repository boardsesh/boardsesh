import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { CloudProgress } from '../attempts/FromCloud';
import { useCopies } from '../attempts/use-copies';
import type { Run } from '../attempts/use-one-at-a-time';
import { usePersonalCopies } from '../attempts/use-personal-copies';
import { useRemoval } from '../attempts/use-removal';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { shareClip } from '../video-post/use-share-clip';
import {
  hasCopy,
  hasOldCopy,
  needsCopy,
  selectionActions,
  startsGroup,
  type SelectionAction,
  type SelectionFacts,
} from './selection-actions';

type Options = {
  archive: Archive;
  selected: readonly Attempt[];
  facts: SelectionFacts;
  run: Run;
  begin: () => AbortController;
  tell: (progress: CloudProgress | null) => void;
  /** Whatever was asked for has happened. */
  done: () => void;
  compare: { tries: (first: Attempt, second: Attempt) => void; beta: (attempt: Attempt) => void };
  onChangeLog: () => void;
  onChangeClimb: () => void;
};

/** The ⋯ of what is selected: every action on saved videos but Post, which has the bar to itself. */
export function useSelectionMenu(options: Options): CompareMenuAction[] {
  const { archive, selected, facts, run, begin, tell, done, compare, onChangeLog, onChangeClimb } = options;
  const { t } = useTranslation('video');
  const { keep, update, drop } = useCopies({ archive, run, tell, begin, done });
  const { evict, removeRemote, exportOriginal } = usePersonalCopies({ archive, run, done });
  const remove = useRemoval(archive, run, begin);
  const [first, second] = selected;

  // Never writes to the logbook: only what this video is called here changes.
  const mark = (outcome: Attempt['outcome']) =>
    void run(async () => {
      await archive.change(
        selected.map(({ id }) => id),
        (id) => archive.edit(id, { outcome }),
      );
      done();
    }, t('attempts.changeFailed'));
  const share = () =>
    void run(async () => {
      const { signal } = begin();
      await shareClip(archive, first, () => !signal.aborted);
    }, t('archivePublish.failed'));

  const rows: Record<SelectionAction, Omit<CompareMenuAction, 'dividerBefore'>> = {
    compareTries: {
      label: t('offer.compare'),
      systemIcon: 'square.split.2x1',
      onSelect: () => compare.tries(first, second),
    },
    compareBeta: {
      label: t('archiveCompare.beta'),
      systemIcon: 'square.split.2x1',
      onSelect: () => compare.beta(first),
    },
    shareInstagram: { label: t('yours.shareInstagram'), systemIcon: 'square.and.arrow.up', onSelect: share },
    changeLog: { label: t('log.change'), systemIcon: 'book', onSelect: onChangeLog },
    changeClimb: { label: t('attempts.move'), systemIcon: 'arrow.triangle.2.circlepath', onSelect: onChangeClimb },
    markSend: { label: t('yours.markSend'), systemIcon: 'checkmark.circle', onSelect: () => mark('send') },
    markAttempt: { label: t('yours.markAttempt'), systemIcon: 'xmark.circle', onSelect: () => mark('try') },
    keepCopy: {
      label: t('copy.keep'),
      systemIcon: 'square.and.arrow.down',
      onSelect: () => keep(selected.filter(needsCopy)),
    },
    updateCopy: {
      label: t('copy.update'),
      systemIcon: 'arrow.clockwise',
      onSelect: () => update(selected.filter(hasOldCopy)),
    },
    removeCopy: { label: t('copy.remove'), systemIcon: 'minus.circle', onSelect: () => drop(selected.filter(hasCopy)) },
    exportOriginal: {
      label: t('storage.export'),
      systemIcon: 'square.and.arrow.up.on.square',
      onSelect: () => exportOriginal(first),
    },
    evict: { label: t('personal.evict'), systemIcon: 'icloud', onSelect: () => evict(first) },
    removeRemote: {
      label: t('personal.remove'),
      systemIcon: 'xmark.icloud',
      destructive: true,
      onSelect: () => removeRemote(first),
    },
    remove: {
      label: t('storage.remove'),
      systemIcon: 'trash',
      destructive: true,
      onSelect: () => remove({ selected, done }),
    },
  };
  return selectionActions(selected, facts).map((action, index, all) => ({
    ...rows[action],
    dividerBefore: startsGroup(action, all[index - 1]),
  }));
}
