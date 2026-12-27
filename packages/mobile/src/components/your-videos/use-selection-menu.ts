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
  type SelectionAction,
  type SelectionFacts,
} from './selection-actions';
import { selectionMenu } from './selection-menu';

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

  const actions: Record<SelectionAction, () => void> = {
    compareTries: () => compare.tries(first, second),
    compareBeta: () => compare.beta(first),
    shareInstagram: share,
    changeLog: onChangeLog,
    changeClimb: onChangeClimb,
    markSend: () => mark('send'),
    markAttempt: () => mark('try'),
    keepCopy: () => keep(selected.filter(needsCopy)),
    updateCopy: () => update(selected.filter(hasOldCopy)),
    removeCopy: () => drop(selected.filter(hasCopy)),
    exportOriginal: () => exportOriginal(first),
    evict: () => evict(first),
    removeRemote: () => removeRemote(first),
    remove: () => remove({ selected, done }),
  };
  return selectionMenu(t, selectionActions(selected, facts), (action) => actions[action]());
}
