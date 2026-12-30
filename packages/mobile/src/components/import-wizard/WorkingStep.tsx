import { useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { runTaskId } from '../../lib/long-tasks/adapters/import-run-record';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { idsOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { useConfirm } from '../../providers/dialog-provider';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { SheetTopBar } from '../SheetTopBar';
import { TaskPage } from '../task-progress/TaskPage';
import { useTaskWords } from '../task-progress/task-words';
import { Text } from '../Text';
import { AttemptStill } from '../attempts/AttemptStill';
import { reviewStill } from '../attempts/review-still';
import type { Pictured } from '../attempts/use-attempt-picture';
import { useSavedClips } from '../attempts/use-saved-clips';
import { RunGrid } from './RunGrid';
import { useRunItems } from './use-import-run';

type ViewProps = {
  /** Above the page: that this import was at work already, or what went wrong. */
  notice: string | null;
  /** Null when there is nothing to stop. */
  onStop: (() => void) | null;
  /** Tries again what went wrong, or goes on after a pause. Null when there is nothing that a tap helps. */
  next: { label: string; onPress: () => void; testID: string } | null;
  onClose: () => void;
  /** `TaskPage` with the grid. */
  children: ReactNode;
};

/** While the videos come in. Closing leaves the import going, so that is ✕ and never Cancel. */
export function WorkingView({ notice, onStop, next, onClose, children }: ViewProps) {
  const { t } = useTranslation('video');
  const actions = useMemo(() => [{ label: t('wizard.stop.action'), destructive: true, systemIcon: 'stop' }], [t]);
  return (
    <>
      <SheetTopBar
        title={t('attempts.import')}
        leading={{ kind: 'close', onPress: onClose, accessibilityHint: t('wizard.working.closeHint') }}
        trailing={next ? { ...next, kind: 'forward', prominent: true } : undefined}
        trailingAccessory={
          onStop ? (
            <AppMenu
              iconName="more"
              accessibilityLabel={t('wizard.working.options')}
              actions={actions}
              onSelectIndex={onStop}
            />
          ) : undefined
        }
      />
      {notice ? (
        <Text variant="subheadline" accessibilityRole="alert" style={styles.notice}>
          {notice}
        </Text>
      ) : null}
      <View style={styles.fill}>{children}</View>
    </>
  );
}

/** Why nothing happens at the moment, or why nothing came in. Null while it is at work. */
export function useHoldUp(record: TaskRecord | undefined): string | null {
  const words = useTaskWords();
  return record && ['waiting', 'paused', 'failed'].includes(record.state.is) ? (words.status(record) ?? null) : null;
}

type Props = {
  archive: Archive;
  run: ImportRun;
  waiting: readonly ReviewClip[];
  notice: string | null;
  onClose: () => void;
};

export function WorkingStep({ archive, run, waiting, notice, onClose }: Props) {
  const { t } = useTranslation('video');
  const confirm = useConfirm();
  const items = useRunItems(archive, run);
  // Some are filed while the others still come in. Those are in the library and no longer in review.
  const waitingIds = useMemo(() => new Set(waiting.map(({ id }) => id)), [waiting]);
  const filedText = JSON.stringify(
    [...idsOf(run.videos, 'landed'), ...idsOf(run.videos, 'repeat')].filter((id) => !waitingIds.has(id)),
  );
  const filedIds = useMemo(() => JSON.parse(filedText) as string[], [filedText]);
  const filed = useSavedClips(archive, filedIds);
  const pictured = useMemo(
    () =>
      new Map<string, Pictured>([
        ...waiting.map((clip) => [clip.id, reviewStill(clip)] as const),
        ...(filed ?? []).map((clip) => [clip.id, clip] as const),
      ]),
    [waiting, filed],
  );
  const renderStill = useCallback(
    (id: string) => {
      const clip = pictured.get(id);
      return clip ? <AttemptStill archive={archive} attempt={clip} style={styles.still} isPlain /> : null;
    },
    [archive, pictured],
  );
  const stop = async () => {
    const { id } = run;
    const isSure = await confirm({
      title: t('wizard.stop.title'),
      message: t('wizard.stop.body'),
      confirmLabel: t('wizard.stop.action'),
      cancelLabel: t('wizard.stop.keep'),
      destructive: true,
    });
    if (isSure && importPipeline.snapshot()?.id === id) {
      importPipeline.stop();
    }
  };
  const { retry, resume } = useTaskActions(runTaskId(run));
  const words = useTaskWords();
  const record = useTask(runTaskId(run));
  const holdUp = useHoldUp(record);
  const hasFailed = run.phase === 'failed';
  const next = () => {
    if (hasFailed) {
      return retry ? { label: t('wizard.pick.again'), onPress: retry, testID: 'import-retry' } : null;
    }
    return record && resume
      ? { label: words.action(record, 'resume'), onPress: resume, testID: 'import-resume' }
      : null;
  };
  const hero = useMemo(() => <RunGrid items={items} renderStill={renderStill} />, [items, renderStill]);
  return (
    <WorkingView
      notice={notice ?? holdUp}
      onStop={hasFailed ? null : () => void stop()}
      next={next()}
      onClose={onClose}
    >
      <TaskPage id={runTaskId(run)} hero={hero} />
    </WorkingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  notice: { paddingHorizontal: spacing[4], paddingVertical: spacing[2], textAlign: 'center' },
  still: { width: '100%', height: '100%', borderRadius: 0 },
});
