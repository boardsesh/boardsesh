import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IMPORT_CLIMBS, importedClimb, savedForStory } from '../../dev/fixtures/import-run';
import { onStage, type Scene } from '../../dev/stories/import-stage';
import type { StoryModule } from '../../dev/stories/types';
import type { RefusalKey } from '../../lib/attempts/import-wizard/filed-videos';
import { useChoose } from '../../providers/dialog-provider';
import { DoneTileView, type DoneTileProps } from './DoneTile';
import { DoneView } from './DoneView';
import { useAskUndoAll } from './use-done';
import { useRefusalWords } from './use-refusal-words';

// The end of an import, on the real view. Undo takes a tile away, as it does in the app.

const noop = () => {};
const VIOLET = '#9784FF';
const grades = new Map(
  IMPORT_CLIMBS.map(({ grade }, index) => [importedClimb(index).climbUuid, { label: grade, color: VIOLET }]),
);
/** The app reads the grade from the phone's catalogue. */
const StoryTile = (props: DoneTileProps) => (
  <DoneTileView {...props} grade={grades.get(props.clip.climbUuid) ?? null} />
);

type DoneProps = Parameters<typeof savedForStory>[0] & {
  canPost?: boolean;
  toLog?: number;
  toShare?: number;
  leftToCheck?: number;
  missed?: number;
  /** The last answer was about this climb. */
  last?: string;
  /** Taken back already. */
  undone?: string;
  refused?: readonly RefusalKey[];
  asksUndoAll?: boolean;
  /** Others can see one of them. */
  isPosted?: boolean;
};

function Done({ archive, canPost = true, last, undone, refused, asksUndoAll, isPosted, ...props }: Scene & DoneProps) {
  const { from, count, isTrimmed, isDoubted, isAttemptsOnly } = props;
  const { toLog = 0, toShare = 0, leftToCheck = 0, missed = 0 } = props;
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const choose = useChoose();
  const refusalWords = useRefusalWords();
  const askUndoAll = useAskUndoAll();
  const [takenBack, setTakenBack] = useState<readonly string[]>(undone ? [undone] : []);
  const undo = useCallback((id: string) => setTakenBack((before) => [...before, id]), []);
  const all = useMemo(
    () => savedForStory({ from, count, isTrimmed, isDoubted, isAttemptsOnly }),
    [from, count, isTrimmed, isDoubted, isAttemptsOnly],
  );
  const tiles = useMemo(() => all.filter(({ clip }) => !takenBack.includes(clip.id)), [all, takenBack]);
  const sends = new Set(tiles.flatMap(({ clip }) => (clip.outcome === 'send' ? [clip.climbUuid] : [])));
  useEffect(() => {
    if (asksUndoAll) {
      void askUndoAll(all.length);
    }
  }, [askUndoAll, asksUndoAll, all]);
  useEffect(() => {
    if (refused) {
      void choose<'ok'>({
        title: t('wizard.refused.title', { count: refused.length }),
        message: refused.map(refusalWords).join('\n'),
        options: [{ value: 'ok', label: common('actions.ok'), cancel: true }],
        cancelValue: 'ok',
      });
    }
  }, [choose, common, refusalWords, refused, t]);
  return (
    <DoneView
      archive={archive}
      VideoTile={StoryTile}
      saved={tiles.length}
      isAllPrivate={!isPosted}
      tiles={tiles}
      toPost={canPost ? sends.size : 0}
      isOnePerClimb={sends.size < tiles.filter(({ clip }) => clip.outcome === 'send').length}
      toLog={toLog}
      toShare={toShare}
      leftToCheck={leftToCheck + takenBack.length}
      readyCount={0}
      missed={missed}
      onRetry={noop}
      notice={null}
      last={last ? { line: t('check.last.line', { answer: last }), onUndo: noop } : null}
      isUndoing={false}
      onOpen={noop}
      onUndo={undo}
      onUndoTrim={noop}
      onUndoAll={noop}
      onPost={noop}
      onLog={noop}
      onShare={noop}
      onCheck={noop}
      onSaveReady={noop}
      onSeeAll={noop}
      onClose={noop}
    />
  );
}

const done = (name: string, props: DoneProps) => onStage(name, (scene) => <Done {...scene} {...props} />);
const refused: readonly RefusalKey[] = ['posted', 'edited'];

const stories: StoryModule = {
  title: 'Import: done',
  stories: {
    three: done('3 videos', { count: 3 }),
    twelve: done('12 videos, with more to do', { count: 12, toLog: 2, leftToCheck: 3, missed: 1, toShare: 3 }),
    longName: done('A long climb name', { from: 2, count: 3 }),
    noSends: done('No sends', { count: 4, isAttemptsOnly: true }),
    doubt: done('With a doubt', { count: 3, isDoubted: true }),
    undone: done('After Undo on one tile', { count: 3, undone: 'video-0' }),
    trimmed: done('Filed with a trim', { count: 3, isTrimmed: true }),
    facts: done('Filed with a trim, and in doubt', { count: 3, isTrimmed: true, isDoubted: true }),
    posted: done('With one that is posted', { count: 3, isPosted: true }),
    last: done('After the last answer', { count: 3, last: IMPORT_CLIMBS[0].name }),
    noPosting: done('Somebody who may not post', { count: 3, canPost: false }),
    refused: done('Undo refused', { count: 12, refused }),
    undoAll: done('Asks before Undo all', { count: 12, asksUndoAll: true }),
    nothing: done('Nothing saved', { count: 0, leftToCheck: 3 }),
  },
};
export default stories;
