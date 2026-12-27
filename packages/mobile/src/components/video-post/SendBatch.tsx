import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openLinkedSend, wasCancelled } from '../../lib/video-post/open-linked-send';
import {
  isStillApproved,
  queueSends,
  sameVideo,
  type ApprovedSend,
  type QueuedSend,
  type SkipReason,
} from '../../lib/video-post/send-batch';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { useSendBatch } from '../../lib/video-post/use-send-batch';
import { useConfirm } from '../../providers/dialog-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { FromCloud, type CloudProgress } from '../attempts/FromCloud';
import { linkedProblem } from '../attempts/linked-problem';
import { useMayFetch } from '../attempts/use-may-fetch';
import { usePhotoAccess } from '../attempts/use-photo-access';
import { Text } from '../Text';
import { opensUpTo } from '../climb-videos/who-watches';
import { SendCard } from './SendCard';
import { storyColors as colors } from '../story-player/story-palette';
import { openPostVideo, type VideoDraft } from './open-post-video';
import { linkedDraft, sendDraft } from './send-draft';
import { useBatchLogs } from './use-batch-logs';
import { useShortAudience } from './use-short-audience';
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
  const { access: photoAccess } = usePhotoAccess();
  const access = useRef(photoAccess);
  access.current = photoAccess;
  const { rulesAccepted, ask, sheet } = useVideoRules();
  const [approved, setApproved] = useState<ApprovedSend[]>([]);
  const [receipts, setReceipts] = useState<QueuedSend[]>([]);
  const [skipped, setSkipped] = useState<ReadonlyMap<string, SkipReason>>(new Map());
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  /** A video that is on its way out of the climber's photos. */
  const getting = useRef<{ release: () => void } | null>(null);
  const [running, setRunning] = useState(false);
  const told = useMemo(
    () => new Set([...(running ? approved.map(({ attempt }) => attempt.id) : []), ...skipped.keys()]),
    [approved, running, skipped],
  );
  const { rows, selected, changed, chosen, posted, live, occupied } = useSendBatch(clips, approved, receipts, told);
  // Also of one whose video left their photos: its cut can be on its way, and it still goes on that log.
  const { logs, askAgain } = useBatchLogs(approved);
  const latestLogs = useRef(logs);
  latestLogs.current = logs;
  const audiences = useShortAudience();
  // What waits for a new answer about its log keeps none of the others back.
  const ready = selected.filter(({ attempt }) => !logs.get(attempt.id)?.needsReview);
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

  // What they approve here is cut later from the file it is now.
  useLayoutEffect(() => archive.films.hold(), [archive]);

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
      const isGone = chosen?.log.uuid != null && latestLogs.current.get(attempt.id)?.needsReview;
      source.batch = queued
        ? { kind: 'queued', id: queued.postId, log: queued.on }
        : {
            kind: 'select',
            chosen: chosen && !isGone ? chosen.log : null,
            revisiting: !!chosen,
            add: (edit, log) => {
              if (!current() || flight.current) {
                return;
              }
              // One for a climb, and one for a video: it can have been on another climb, with a log for others.
              setApproved((before) => [
                ...before.filter(
                  (item) => item.attempt.id !== attempt.id && sendSlot(item.attempt) !== sendSlot(attempt),
                ),
                { attempt, edit, log },
              ]);
              setSkipped((before) => new Map([...before].filter(([id]) => id !== attempt.id)));
            },
            takeBack: () => {
              if (current() && !flight.current) {
                setApproved((before) => before.filter((item) => item.attempt.id !== attempt.id));
              }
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
      // The post owns its cut. Never offer a replacement at the same local path to Instagram.
      const showPosted = (posted: QueuedSend) =>
        edit(sendDraft(archive, posted.attempt, ''), posted.attempt, undefined, posted);
      if (queued && !sameVideo(queued.attempt, attempt)) {
        showPosted(queued);
        return;
      }
      // A kept file may appear before the Photos row refreshes. Open that row with a source check.
      const uri = !attempt.link || attempt.isKept ? archive.uri(attempt.id) : null;
      if (uri) {
        edit(sendDraft(archive, attempt, uri), attempt, chosen, queued);
        return;
      }
      if (!attempt.link) {
        setFailed(t('archivePublish.failed'));
        return;
      }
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
          if (queued && !sameVideo(queued.attempt, opened.attempt)) {
            send.release();
            showPosted(queued);
            return;
          }
          // What they picked before belongs to the video the way it was then.
          const earlier = chosen && isStillApproved(chosen, opened.attempt) ? chosen : undefined;
          edit(linkedDraft(archive, opened), opened.attempt, earlier, queued);
        },
        (failure: unknown) => {
          done();
          if (queued && !wasCancelled(failure) && current() && visible.current) {
            showPosted(queued);
          } else {
            setFailed(
              wasCancelled(failure)
                ? null
                : (linkedProblem(failure, t, access.current, attempt) ?? t('archivePublish.failed')),
            );
          }
        },
      );
    },
    [archive, canStart, current, edit, mayFetch, t],
  );

  /** Nobody gets to watch whom the question didn't name. That video waits for the next one. */
  const isLogGood = ({ attempt, log: { audience } }: ApprovedSend, known = latestLogs.current) => {
    const now = known.get(attempt.id);
    if (!now || now.needsReview) {
      return false;
    }
    return audience === 'public' || audience === now.audience || opensUpTo(audience, now.audience) === null;
  };
  const post = async () => {
    if (!canStart() || !rulesAccepted || !ready.length) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setFailed(null);
    setRunning(true);
    try {
      const latest = await askAgain(ready, controller.signal);
      if (!current() || controller.signal.aborted) {
        return;
      }
      // For the people that the question names, whatever happens to the logs meanwhile.
      const names = new Map<string, string[]>();
      const asked = ready.flatMap((item) => {
        const { attempt, log } = item;
        const now = latest.get(attempt.id);
        if (!now || now.needsReview) {
          return [];
        }
        const who = audiences[now.who];
        names.set(who, [...(names.get(who) ?? []), attempt.climbName]);
        return [{ ...item, log: { ...log, audience: now.audience } }];
      });
      if (!asked.length) {
        // There is no question to show. The cards hear it from the server later, and the tap wants an answer now.
        const words = t('sendBatch.logChanged');
        setSkipped((before) => new Map([...before, ...ready.map(({ attempt }) => [attempt.id, { words }] as const)]));
        return;
      }
      const yes = await confirm({
        title: t('sendBatch.post', { number: asked.length }),
        message: [...[...names].map(([who, climbs]) => `${who}: ${climbs.join(', ')}`), t('sendBatch.confirm')].join(
          '\n\n',
        ),
        confirmLabel: t('post.post'),
        cancelLabel: common('actions.cancel'),
      });
      if (!yes || !current() || controller.signal.aborted) {
        return;
      }
      setSkipped(new Map());
      const refused = new Set<string>();
      await queueSends({
        archive,
        selected: asked,
        generation,
        signal: controller.signal,
        mayFetch,
        isLogGood: (item) => isLogGood(item),
        isLogStillGood: async (item) => {
          const answer = await askAgain([item], controller.signal);
          // The screen can have heard more meanwhile, such as other privacy settings.
          const isGood = isLogGood(item, answer) && isLogGood(item);
          if (!isGood) {
            refused.add(item.attempt.id);
          }
          return isGood;
        },
        onLogSaved: (id, on) =>
          setApproved((before) =>
            before.map((item) =>
              item.attempt.id === id
                ? { ...item, log: { ...item.log, uuid: on.uuid, isSavedHere: true, settle: async () => on } }
                : item,
            ),
          ),
        onQueued: (item) => {
          if (!current()) {
            return;
          }
          setReceipts((before) => [...before, item]);
          setApproved((before) => before.filter((other) => other.attempt.id !== item.attempt.id));
        },
        onSkipped: (id, reason) => {
          const isLogChanged = refused.has(id) || asked.some((item) => item.attempt.id === id && !isLogGood(item));
          const why = reason === 'other' && isLogChanged ? { words: t('sendBatch.logChanged') } : reason;
          setSkipped((before) => new Map(before).set(id, why));
        },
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
          who={logs.get(item.id)?.who}
          needsReview={chosen.has(item.id) && logs.get(item.id)?.needsReview === true}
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
    [archive, changed, chosen, logs, posted, live, occupied, skipped, running, review, remove],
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
            title={t('sendBatch.post', { number: ready.length })}
            disabled={!ready.length}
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
