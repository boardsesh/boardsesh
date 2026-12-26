import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { coverTime } from '@boardsesh/video-edit';
import { AppState, BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import {
  eligibleSend,
  queueSends,
  sameSend,
  type ApprovedSend,
  type QueuedSend,
} from '../../lib/video-post/send-batch';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { useAllVideoPosts } from '../../lib/video-post/use-video-posts';
import { useConfirm } from '../../providers/dialog-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';
import { AttemptStill } from '../attempts/AttemptStill';
import { storyColors as colors } from '../story-player/story-palette';
import { formatMoment } from '../video-compare/format-clock';
import { openPostVideo } from './open-post-video';
import { sendDraft } from './send-draft';
import { useVideoRules } from './use-video-rules';

type Props = { archive: Archive; clips: readonly Attempt[]; onClose: () => void };

/** Each edit is approved in the regular video editor. Nothing leaves until Post is confirmed. */
export function SendBatch({ archive, clips, onClose }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const generation = useAuthGeneration();
  const focused = useIsFocused();
  const confirm = useConfirm();
  const { rulesAccepted, ask, sheet } = useVideoRules();
  const [approved, setApproved] = useState<ApprovedSend[]>([]);
  const [receipts, setReceipts] = useState<QueuedSend[]>([]);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [running, setRunning] = useState(false);
  const posts = useAllVideoPosts(receipts.length > 0);
  const [failed, setFailed] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const visible = useRef(false);
  useKeepAwakeWhile(running && focused, 'post-sends');
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    visible.current = focused;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        flight.current?.abort();
      }
    });
    return () => {
      visible.current = false;
      flight.current?.abort();
      sub.remove();
    };
  }, [focused, generation, archive, rulesAccepted]);

  const current = () => mounted.current && archive.current();
  const canStart = () => current() && visible.current && AppState.currentState === 'active' && !flight.current;
  const rows = clips.filter((clip) => eligibleSend(clip) || receipts.some((r) => sameSend(r.attempt, clip)));
  const selected = approved.filter(({ attempt }) => rows.some((row) => eligibleSend(row) && sameSend(attempt, row)));
  // A retry can change the queue ID, but it keeps the same independent copy.
  const liveReceipts = receipts.flatMap((receipt) => {
    const live = posts.find(
      (post) => post.id === receipt.postId || (receipt.queueUri && post.uri === receipt.queueUri),
    );
    return live ? [{ ...receipt, postId: live.id }] : [];
  });
  const { requestClose } = useUnsavedSheetGuard({
    visible: focused,
    dirty: selected.length > 0,
    busy: running,
    onClose,
  });
  useLayoutEffect(() => {
    if (!focused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!flight.current) {
        void requestClose();
      }
      return true;
    });
    return () => back.remove();
  }, [focused, requestClose]);
  const review = (attempt: Attempt, chosen?: ApprovedSend, queued?: QueuedSend) => {
    if (!canStart()) {
      return;
    }
    const uri = archive.uri(attempt.id);
    if (!uri) {
      setFailed(true);
      return;
    }
    setFailed(false);
    const draft = sendDraft(archive, attempt, uri);
    const source = draft.archive;
    source.current = current;
    source.edit = queued?.edit ?? chosen?.edit ?? source.edit;
    source.batch = queued
      ? { kind: 'queued', id: queued.postId }
      : {
          kind: 'select',
          revisiting: !!chosen,
          add: (edit) => {
            if (!current() || flight.current) {
              return;
            }
            setApproved((before) => [
              ...before.filter((item) => sendSlot(item.attempt) !== sendSlot(attempt)),
              { attempt, edit },
            ]);
            setSkipped((before) => new Set([...before].filter((id) => id !== attempt.id)));
          },
        };
    openPostVideo(draft);
  };

  const post = async () => {
    if (!canStart() || !rulesAccepted || !selected.length) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setFailed(false);
    try {
      const yes = await confirm({
        title: t('sendBatch.post', { number: selected.length }),
        message: t('sendBatch.confirm'),
        confirmLabel: t('post.post'),
        cancelLabel: common('actions.cancel'),
      });
      if (!yes || !current() || controller.signal.aborted) {
        return;
      }
      setRunning(true);
      setSkipped(new Set());
      await queueSends({
        archive,
        selected,
        generation,
        signal: controller.signal,
        onQueued: (item) => {
          if (!current()) {
            return;
          }
          setReceipts((before) => [...before, item]);
          setApproved((before) => before.filter((other) => other.attempt.id !== item.attempt.id));
        },
        onSkipped: (id) => setSkipped((before) => new Set([...before, id])),
      });
    } catch {
      if (current() && !controller.signal.aborted) {
        setFailed(true);
      }
    } finally {
      flight.current = null;
      if (current()) {
        setRunning(false);
      }
    }
  };

  // Acceptance closes its own sheet first. The next, separate prompt must use
  // today's rules and the still-visible selection, even after a refetch.
  const latestPost = useRef(post);
  useLayoutEffect(() => {
    latestPost.current = post;
  });

  function renderRow({ item }: { item: Attempt }) {
    const chosen = selected.find(({ attempt }) => attempt.id === item.id);
    const receipt = receipts.find(({ attempt }) => sameSend(attempt, item));
    const queued = liveReceipts.find(({ attempt }) => sameSend(attempt, item));
    const edit = receipt?.edit ?? chosen?.edit;
    const occupied = [...selected, ...liveReceipts].some(
      ({ attempt }) => sendSlot(attempt) === sendSlot(item) && attempt.id !== item.id,
    );
    const trim = edit && [formatMoment(edit.trim.startMs / 1000), formatMoment(edit.trim.endMs / 1000)].join(' – ');
    const title = [item.climbName, item.boardName, item.angle + '°', item.isMirror && t('attempts.mirror')]
      .filter(Boolean)
      .join(' · ');
    return (
      <View style={styles.card}>
        <View style={styles.row}>
          <AttemptStill
            archive={archive}
            attempt={edit ? { ...item, coverMs: coverTime(edit) } : item}
            style={styles.poster}
          />
          <View style={styles.words}>
            <Text variant="headline" color={colors.label}>
              {title}
            </Text>
            <Text variant="footnote" color={colors.secondaryLabel}>
              {t('sendBatch.take', { number: item.attemptNumber })}
            </Text>
            {edit ? (
              <Text variant="footnote" color={colors.label}>
                {trim} · {edit.muted ? t('post.soundOff') : t('post.soundOn')}
              </Text>
            ) : null}
            {skipped.has(item.id) ? (
              <Text variant="footnote" color={colors.error}>
                {t('sendBatch.skipped')}
              </Text>
            ) : null}
          </View>
        </View>
        {receipt && !queued ? (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {t('sendBatch.noLongerQueued')}
          </Text>
        ) : null}
        {occupied ? (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {t('sendBatch.occupied')}
          </Text>
        ) : (
          <>
            <Button
              disabled={running || (!!receipt && !queued)}
              variant="tonal"
              title={queued ? t('sendBatch.queued') : t('archivePublish.review')}
              onPress={() => review(item, chosen, queued)}
              ignoreContainerSafeArea
            />
            {chosen ? (
              <Button
                disabled={running}
                title={t('sendBatch.remove')}
                variant="text"
                onPress={() => setApproved((before) => before.filter((row) => row.attempt.id !== item.id))}
                ignoreContainerSafeArea
              />
            ) : null}
          </>
        )}
      </View>
    );
  }
  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(clip) => clip.id}
        renderItem={renderRow}
        contentContainerStyle={[styles.list, { paddingBottom: bottom + spacing[4] }]}
        ListHeaderComponent={
          <View style={styles.group}>
            <Button
              title={t('sendBatch.back')}
              onPress={() => void requestClose()}
              disabled={running}
              variant="text"
              ignoreContainerSafeArea
            />
            <Text variant="title2" emphasized color={colors.label}>
              {t('sendBatch.choose')}
            </Text>
            <Text variant="subheadline" color={colors.secondaryLabel}>
              {t('sendBatch.note')}
            </Text>
          </View>
        }
      />
      <View style={[styles.footer, { paddingBottom: bottom + spacing[2] }]}>
        {liveReceipts.length || skipped.size ? (
          <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
            {t('sendBatch.summary', { queued: liveReceipts.length, skipped: skipped.size })}
          </Text>
        ) : null}
        {failed ? (
          <Text color={colors.error} variant="footnote">
            {t('archivePublish.failed')}
          </Text>
        ) : null}
        {running ? (
          <Button
            title={t('sendBatch.stop')}
            variant="tonal"
            onPress={() => flight.current?.abort()}
            ignoreContainerSafeArea
          />
        ) : (
          <Button
            title={t('sendBatch.post', { number: selected.length })}
            disabled={!selected.length}
            onPress={() => (rulesAccepted ? void post() : ask(() => void latestPost.current()))}
            ignoreContainerSafeArea
          />
        )}
      </View>
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing[4], gap: spacing[3] },
  card: { padding: spacing[3], gap: spacing[2], borderRadius: borderRadius.xl, backgroundColor: colors.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1, gap: spacing[1] },
  poster: { width: 48, height: 68, borderRadius: borderRadius.md },
  footer: { paddingHorizontal: spacing[4], paddingTop: spacing[2], gap: spacing[2] },
  group: { gap: spacing[2] },
});
