import { ManageAttempts } from './ManageAttempts';
import { FlashList } from '@shopify/flash-list';
import { useIsFocused } from 'expo-router';
import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDatabaseHandle } from '../../db';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import { moveAttempts } from '../../lib/attempts/move-attempts';
import { projectKey } from '../../lib/attempts/review-groups';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isBoardCodeScannerAvailable } from '../../lib/board-code-scanner/camera-module';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { isPostGone, useIsPosted } from '../climb-videos/use-post-fates';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { AttemptPublish } from '../video-post/AttemptPublish';
import { AttemptCompare } from '../video-compare/AttemptCompare';
import { RecordAttempts } from './RecordAttempts';
import { AttachAttempts } from './AttachAttempts';
import { MoveAttempts } from './MoveAttempts';
import { Filters } from './AttemptFilters';
import { AttemptRow } from './AttemptRow';
import { PostedRows } from './PostedRows';
import { selectionAfterMark, toggleSelection, withNewLinks, type AttemptFilters } from './attempt-view';
import { useAttempts } from './use-attempts';
import { FindVideos } from './FindVideos';
import { FromCloud, type CloudProgress } from './FromCloud';
import { FilmGate } from './FilmGate';
import { ImportGate } from './ImportGate';
import { OutOfReach } from './OutOfReach';
import { useAttemptImport } from './use-attempt-import';
import { useFilmSave } from './use-film-save';
import { useOneAtATime } from './use-one-at-a-time';
import { useRemoval } from './use-removal';
import { useWatching } from './use-watching';
import { WatchAttempt } from './WatchAttempt';

export type MyAttemptsProps = {
  archive: Archive;
  project: AttemptProject;
  /** Starts with this one playing. Back from it is the list. */
  play?: Attempt;
  onClose: () => void;
};
const key = (attempt: Attempt) => attempt.id;

export function MyAttempts({ archive, project, play, onClose }: MyAttemptsProps) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const { brandColors, systemColors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const [filters, setFilters] = useState<AttemptFilters>({ thisLog: project.tickUuid !== null });
  const { clips, angles, loading, failed, reload, next } = useAttempts(archive, project, filters);
  const [ticked, setSelected] = useState<Attempt[]>([]);
  const selected = useMemo(() => withNewLinks(ticked, clips), [ticked, clips]);
  const [attaching, setAttaching] = useState(false);
  const [moving, setMoving] = useState<Attempt[]>();
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  const { watching, stuck, watch: open, close: stopWatching } = useWatching(archive, setCloud);
  const [camera, setCamera] = useState(false);
  const { run, begin, working, busy, problem, setProblem, notice, setNotice } = useOneAtATime(archive);
  const isAway = camera || moving !== undefined;
  const films = useFilmSave(archive, { isAway, startsPlaying: play !== undefined, working, setNotice });
  const askRemoval = useRemoval(archive, run, begin);
  const focused = useIsFocused();

  const { gate, pick } = useAttemptImport({
    archive,
    project,
    run,
    setProblem,
    setNotice,
    onSaved: ({ everyLog }) => {
      setSelected([]);
      setFilters({ thisLog: project.tickUuid !== null && !everyLog });
    },
  });

  const watch = useCallback(
    (attempt: Attempt) => void run(() => open(attempt), t('attempts.unavailable')),
    [open, run, t],
  );

  const toPlay = useRef(play);
  useEffect(() => {
    if (toPlay.current) {
      watch(toPlay.current);
      toPlay.current = undefined;
    }
  }, [watch]);

  const attach = useCallback(
    (tickUuid: string | null) => {
      void run(async () => {
        const sessionId = await attachmentSession(getDatabaseHandle(), archive.owner, project, selected, tickUuid);
        await archive.attach(
          selected.map((clip) => clip.id),
          tickUuid,
          sessionId,
        );
        setSelected([]);
        setAttaching(false);
      }, t('attempts.changeFailed'));
    },
    [archive, run, selected, project, t],
  );

  const stopMoving = useCallback(() => setMoving(undefined), []);
  const move = (to: AttemptProject) => {
    if (!moving || moving.every((clip) => projectKey(clip) === projectKey(to))) {
      return stopMoving();
    }
    void run(async () => {
      try {
        await moveAttempts(
          archive,
          moving.map(({ id }) => id),
          to,
          isPostGone,
        );
        setSelected([]);
        const name = to.climbName || session('detail.unknownClimb');
        setNotice(t('attempts.moved', { count: moving.length, name }));
      } finally {
        stopMoving();
      }
    }, t('attempts.changeFailed'));
  };

  const one = selected.length === 1 ? selected[0] : null;
  const mark = () => {
    if (!one) {
      return;
    }
    const outcome = one.outcome === 'send' ? 'try' : 'send';
    void run(async () => {
      await archive.update(one.id, { outcome });
      setSelected((current) => selectionAfterMark(current, one.id, outcome, filters));
    }, t('attempts.changeFailed'));
  };

  const cancel = useCallback(() => {
    if (working.current) {
      cloud?.stop();
      return;
    }
    setProblem(undefined);
    setAttaching(false);
    stopWatching();
  }, [cloud, stopWatching]);
  useEffect(() => {
    if (!focused || !(attaching || busy || stuck)) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => back.remove();
  }, [focused, attaching, busy, stuck, cancel]);

  const toggle = useCallback((attempt: Attempt) => {
    if (!working.current) {
      setSelected((current) => toggleSelection(current, attempt));
      setProblem(undefined);
    }
  }, []);
  const checked = useMemo(() => new Set(selected.map(({ id }) => id)), [selected]);
  const renderRow = useCallback(
    ({ item }: { item: Attempt }) => (
      <AttemptRow archive={archive} attempt={item} checked={checked.has(item.id)} onWatch={watch} onToggle={toggle} />
    ),
    [archive, checked, toggle, watch],
  );

  // A posted video shows this climb to others.
  const isPosted = useIsPosted(selected.map(({ postId }) => postId));
  const indicator = loading ? <ActivityIndicator accessibilityLabel={common('actions.loading')} /> : null;
  const content = () => {
    if (camera) {
      return <RecordAttempts project={project} archive={archive} onClose={() => setCamera(false)} />;
    }
    if (watching) {
      return (
        <WatchAttempt
          {...watching}
          archive={archive}
          onClose={cancel}
          onSaved={(updated) => {
            setSelected((before) =>
              selectionAfterMark(
                before.map((clip) => (clip.id === updated.id ? updated : clip)),
                updated.id,
                updated.outcome,
                filters,
              ),
            );
            cancel();
          }}
        />
      );
    }
    if (stuck) {
      const attempt = clips.find(({ id }) => id === stuck.attempt.id) ?? stuck.attempt;
      return (
        <OutOfReach
          archive={archive}
          attempt={attempt}
          code={stuck.code}
          cloud={cloud}
          busy={busy}
          again={() => watch(attempt)}
          onRemove={() =>
            askRemoval({
              selected: [attempt],
              done: () => {
                setSelected((before) => before.filter(({ id }) => id !== attempt.id));
                stopWatching();
              },
            })
          }
          onClose={cancel}
        />
      );
    }
    if (attaching) {
      return <AttachAttempts project={project} clips={selected} onLink={attach} onCancel={cancel} busy={busy} />;
    }
    return (
      <>
        <SheetTopBar
          title={t('attempts.title')}
          leading={{ kind: 'close', onPress: onClose, disabled: busy }}
          trailing={
            selected.length > 0
              ? { label: common('actions.clear'), onPress: () => setSelected([]), disabled: busy }
              : undefined
          }
        />
        <FlashList
          data={clips}
          renderItem={renderRow}
          keyExtractor={key}
          extraData={checked}
          contentContainerStyle={styles.content}
          onEndReached={next}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            <View style={styles.stack}>
              <Text variant="title2" accessibilityRole="header">
                {project.climbName || session('detail.unknownClimb')}
              </Text>
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {t('attempts.private')}
              </Text>
              <View style={styles.row}>
                {isBoardCodeScannerAvailable() ? (
                  <Button
                    title={t('attempts.record')}
                    icon="video"
                    disabled={busy}
                    testID="record-attempt"
                    onPress={() => {
                      if (!working.current) {
                        setProblem(undefined);
                        setFilters({ thisLog: project.tickUuid !== null });
                        setSelected([]);
                        setCamera(true);
                      }
                    }}
                  />
                ) : null}
                <Button
                  title={t('attempts.import')}
                  variant="tonal"
                  onPress={pick}
                  disabled={busy}
                  testID="import-attempts"
                />
              </View>
              {clips.some(({ link }) => link === 'unmatched') ? <FindVideos archive={archive} /> : null}
              <Filters
                angles={angles}
                fromLog={project.tickUuid !== null}
                filters={filters}
                setFilters={(nextFilters) => {
                  setSelected([]);
                  setFilters(nextFilters);
                }}
              />
              <PostedRows project={project} filters={filters} clips={clips} />
            </View>
          }
          ListEmptyComponent={
            !loading && !failed ? (
              <Text variant="body">{filters.thisLog ? t('attempts.emptyLog') : t('attempts.empty')}</Text>
            ) : null
          }
          ListFooterComponent={failed ? <Button title={common('actions.retry')} onPress={reload} /> : indicator}
        />
        {cloud ? <FromCloud {...cloud} /> : null}
        {busy && !cloud ? <ActivityIndicator accessibilityLabel={common('actions.loading')} /> : null}
        {selected.length > 0 ? (
          <ScrollView style={styles.actions} contentContainerStyle={styles.stack} alwaysBounceVertical={false}>
            <View style={styles.row}>
              <Text variant="headline" accessibilityLiveRegion="polite">
                {t('attempts.selected', { number: selected.length })}
              </Text>
              <Button title={t('attempts.attach')} variant="tonal" onPress={() => setAttaching(true)} disabled={busy} />
              {isPosted ? null : (
                <Button
                  title={t('attempts.move')}
                  variant="text"
                  onPress={() => setMoving([...selected].sort((left, right) => left.recordedAt - right.recordedAt))}
                  disabled={busy}
                  testID="move-attempts"
                />
              )}
              {one ? (
                <Button
                  title={one.outcome === 'send' ? t('attempts.markTry') : t('attempts.markSend')}
                  variant="text"
                  onPress={mark}
                  disabled={busy}
                />
              ) : null}
            </View>
            {isPosted ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('attempts.movePosted')}
              </Text>
            ) : null}
            {!busy ? (
              <ManageAttempts
                archive={archive}
                displayed={clips}
                selected={selected}
                run={run}
                tell={setCloud}
                begin={begin}
                clear={() => setSelected([])}
              />
            ) : null}
            {selected.length <= 2 && !busy ? <AttemptCompare selected={selected} /> : null}
            {one?.outcome === 'send' && !busy ? <AttemptPublish attempt={one} /> : null}
          </ScrollView>
        ) : null}
      </>
    );
  };

  if (gate.step) {
    return <ImportGate gate={gate} step={gate.step} />;
  }
  if (films.isAsking) {
    return <FilmGate onAnswer={films.answer} />;
  }
  if (moving) {
    return <MoveAttempts archive={archive} clips={moving} busy={busy} onMove={move} onClose={stopMoving} />;
  }
  return (
    <PostHogMaskView
      style={[styles.fill, { backgroundColor: systemColors.background, paddingTop: top, paddingBottom: bottom }]}
    >
      <ReadableColumn style={styles.fill}>
        {problem ? (
          <Text accessibilityRole="alert" variant="body" color={brandColors.error} style={styles.content}>
            {problem}
          </Text>
        ) : null}
        {notice ? (
          <Text accessibilityLiveRegion="polite" variant="subheadline" style={styles.content}>
            {notice}
          </Text>
        ) : null}
        {content()}
      </ReadableColumn>
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stack: { gap: spacing[2], paddingVertical: spacing[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  content: { paddingHorizontal: spacing[4] },
  actions: { flexGrow: 0, maxHeight: '42%', paddingHorizontal: spacing[4] },
});
