import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openLinkedSend, wasCancelled } from '../../lib/video-post/open-linked-send';
import { queueSends, sameSend, type ApprovedSend, type QueuedSend } from '../../lib/video-post/send-batch';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { useSendBatch } from '../../lib/video-post/use-send-batch';
import { useConfirm } from '../../providers/dialog-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { FromCloud, type CloudProgress } from '../attempts/FromCloud';
import { linkedProblem } from '../attempts/linked-problem';
import { useMayFetch } from '../attempts/use-may-fetch';
import { Text } from '../Text';
import { SendCard, type SkipReason } from './SendCard';
import { storyColors as colors } from '../story-player/story-palette';
import { openPostVideo, type VideoDraft } from './open-post-video';
import { linkedDraft, sendDraft } from './send-draft';
import { useVideoRules } from './use-video-rules';

type Props = { archive: Archive; clips: readonly Attempt[]; onClose: () => void };

const keyOf = (clip: Attempt) => clip.id;

/** Each edit is approved in the regular video editor. Nothing leaves until Post is confirmed. */
export function SendBatch({ archive, clips, onClose }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const generation = useAuthGeneration();
  const focused = useIsFocused();
  const confirm = useConfirm();
  const mayFetch = useMayFetch();
  const { rulesAccepted, ask, sheet } = useVideoRules();
  const [approved, setApproved] = useState<ApprovedSend[]>([]);
  const [receipts, setReceipts] = useState<QueuedSend[]>([]);
  const [skipped, setSkipped] = useState<ReadonlyMap<string, SkipReason>>(new Map());
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  /** A video that is on its way out of the climber's photos. */
  const getting = useRef<{ release: () => void } | null>(null);
  const [running, setRunning] = useState(false);
  const { rows, selected, changed, chosen, posted, live, occupied } = useSendBatch(clips, approved, receipts);
  const [failed, setFailed] = useState<string | null>(null);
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
      getting.current?.release();
      sub.remove();
    };
  }, [focused, generation, archive, rulesAccepted]);

  const current = useCallback(() => mounted.current && archive.current(), [archive]);
  const canStart = useCallback(
    () => current() && visible.current && AppState.currentState === 'active' && !flight.current && !getting.current,
    [current],
  );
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
      if (getting.current) {
        getting.current.release();
      } else if (!flight.current) {
        void requestClose();
      }
      return true;
    });
    return () => back.remove();
  }, [focused, requestClose]);
  const edit = useCallback(
    (
      draft: VideoDraft & { archive: NonNullable<VideoDraft['archive']> },
      attempt: Attempt,
      chosen?: ApprovedSend,
      queued?: QueuedSend,
    ) => {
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
              setSkipped((before) => new Map([...before].filter(([id]) => id !== attempt.id)));
            },
          };
      openPostVideo(draft);
    },
    [current],
  );
  const review = useCallback(
    (attempt: Attempt, chosen?: ApprovedSend, queued?: QueuedSend) => {
      if (!canStart()) {
        return;
      }
      setFailed(null);
      const uri = archive.uri(attempt.id);
      if (uri) {
        edit(sendDraft(archive, attempt, uri), attempt, chosen, queued);
        return;
      }
      if (!attempt.link) {
        setFailed(t('archivePublish.failed'));
        return;
      }
      // The post is a file of its own, and stays when its video left their photos or became another one.
      const showPosted = (posted: QueuedSend) =>
        edit(sendDraft(archive, posted.attempt, ''), posted.attempt, undefined, posted);
      const send = openLinkedSend(
        archive,
        attempt,
        (fraction) => setCloud(fraction < 1 ? { fraction, stop: send.release } : null),
        mayFetch,
      );
      getting.current = send;
      const done = () => {
        getting.current = null;
        setCloud(null);
      };
      void send.opened.then(
        (opened) => {
          done();
          if (!current() || !visible.current) {
            send.release();
            return;
          }
          if (queued && !sameSend(queued.attempt, opened.attempt)) {
            send.release();
            showPosted(queued);
            return;
          }
          // What they picked before belongs to the video the way it was then.
          const earlier = chosen && sameSend(chosen.attempt, opened.attempt) ? chosen : undefined;
          edit(linkedDraft(archive, opened), opened.attempt, earlier, queued);
        },
        (failure: unknown) => {
          done();
          if (queued && !wasCancelled(failure) && current() && visible.current) {
            showPosted(queued);
          } else {
            setFailed(
              wasCancelled(failure) ? null : (linkedProblem(failure, t, attempt) ?? t('archivePublish.failed')),
            );
          }
        },
      );
    },
    [archive, canStart, current, edit, mayFetch, t],
  );

  const post = async () => {
    if (!canStart() || !rulesAccepted || !selected.length) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setFailed(null);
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
      setSkipped(new Map());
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
        onSkipped: (id, reason) => setSkipped((before) => new Map([...before, [id, reason ?? 'other']])),
      });
    } catch {
      if (current() && !controller.signal.aborted) {
        setFailed(t('archivePublish.failed'));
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

  const remove = useCallback((id: string) => {
    setApproved((before) => before.filter((row) => row.attempt.id !== id));
  }, []);
  const renderRow = useCallback(
    ({ item }: { item: Attempt }) => {
      const receipt = posted.get(item.id);
      return (
        <SendCard
          {...item}
          archive={archive}
          chosen={chosen.get(item.id)}
          receipt={receipt}
          queued={receipt && live.get(item.id)}
          occupied={occupied(item)}
          skipped={changed.has(item.id) ? 'changed' : skipped.get(item.id)}
          running={running}
          review={review}
          remove={remove}
        />
      );
    },
    [archive, changed, chosen, posted, live, occupied, skipped, running, review, remove],
  );

  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={keyOf}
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
        {live.size || skipped.size ? (
          <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
            {t('sendBatch.summary', { queued: live.size, skipped: skipped.size })}
          </Text>
        ) : null}
        {failed ? (
          <Text color={colors.error} variant="footnote">
            {failed}
          </Text>
        ) : null}
        {cloud ? <FromCloud {...cloud} color={colors.label} /> : null}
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
  footer: { paddingHorizontal: spacing[4], paddingTop: spacing[2], gap: spacing[2] },
  group: { gap: spacing[2] },
});
