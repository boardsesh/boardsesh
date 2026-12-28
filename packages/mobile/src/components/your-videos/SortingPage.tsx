import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import { canSplit } from '../attempts/can-split';
import { useReviewText } from '../attempts/review-text';
import type { VideoReview } from '../attempts/use-video-review';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { formatClock } from '../video-compare/format-clock';
import type { TransportSound } from '../video-compare/CompareTransport';
import type { WatchPlace } from '../video-player/WatchPlayer';
import type { PageTurns } from '../video-player/WatchStage';
import { ClipPage } from './ClipPage';
import { useClimbWords } from './use-climb-words';
import { useSortingParts } from './use-sorting-parts';
import { useSortingSource } from './use-sorting-source';

type SortingPageProps = {
  archive: Archive;
  review: VideoReview;
  reading: ReadClip;
  /** False under another screen. */
  focused: boolean;
  /** The one in front of them. What the review says is about that one. */
  isActive: boolean;
  /** They came from another page, by a swipe or an answer. */
  hasTurned: boolean;
  turns: PageTurns;
  sound: TransportSound;
  /** Room above the answers for what there is to say about the import. */
  above: number;
};

/** The ⋯ of a video while sorting. */
function useSortingMenu({
  review,
  reading: { clip, project, playbackMs },
  isActive,
}: Pick<SortingPageProps, 'review' | 'reading' | 'isActive'>) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { busy, canAdd } = review;
  const remove = () =>
    Alert.alert(t('bulk.remove'), clip.link ? t('storage.removeLinked', { count: 1 }) : t('bulk.original'), [
      { text: common('actions.cancel'), style: 'cancel' },
      { text: t('bulk.removeAction'), style: 'destructive', onPress: review.remove },
    ]);
  const items: CompareMenuAction[] = [];
  if (review.changeTrim) {
    const label = review.trimmed ? t('bulk.undoTrim') : t('bulk.useTrim');
    items.push({ label, disabled: busy, onSelect: review.changeTrim });
  } else if (review.checkSingle) {
    items.push({ label: t('bulk.scanOne'), disabled: busy, onSelect: review.checkSingle });
  }
  if (canSplit(clip) && (playbackMs === undefined || playbackMs >= 2000)) {
    items.push({ label: t('turns.find'), disabled: !canAdd, onSelect: review.findTurns });
  }
  items.push(
    {
      label: project ? t('yours.change') : t('share.title'),
      disabled: busy,
      onSelect: () => review.chooseFor([clip.id]),
    },
    { label: t('bulk.skip'), disabled: busy, onSelect: review.skip },
    { label: t('bulk.more'), disabled: !canAdd, onSelect: review.add },
    { label: t('bulk.removeAction'), destructive: true, dividerBefore: true, disabled: busy, onSelect: remove },
  );
  // The review does it to the one in front. Halfway through a swipe that is not this one.
  return items.map((item) => ({ ...item, onSelect: () => isActive && item.onSelect() }));
}

/** One video that waits for its climb and its result. */
export function SortingPage({
  archive,
  review,
  reading,
  focused,
  isActive,
  hasTurned,
  turns,
  sound,
  above,
}: SortingPageProps) {
  const { t } = useTranslation('video');
  const { boardOf, evidence, whenOf, join } = useReviewText();
  const reducesMotion = useReducedMotion();
  const { clip, project, outcome, playbackMs } = reading;
  const { ordered, groups, busy, loading, endings } = review;
  const trims = endings?.trims;
  const trim = trims?.selected.get(clip.id);
  const isTrimOffered = trims?.offered.has(clip.id) ?? false;

  // A trim plays from its start to its end, as it will be saved. Without one, a finish that was found goes over and
  // over, until they have left the video somewhere else.
  const seconds = (playbackMs ?? clip.durationMs) / 1000;
  const kept = trim ? { start: trim.startMs / 1000, end: trim.endMs / 1000 } : null;
  const finish = isActive && !trim ? review.endingLoop : undefined;
  const from = isActive ? review.initialTime : 0;
  const start: WatchPlace = {
    opening:
      finish && from === 0
        ? { at: finish[0], rate: 1, loop: finish }
        : { at: Math.max(0, Math.min(seconds, from) - (kept?.start ?? 0)), rate: 1 },
    // Back from the climbs it stands where they left it. A swipe or an answer goes on with the next one.
    runs: !reducesMotion && (hasTurned || from === 0),
  };

  const isCovered = !focused;
  const { watchable, notice, ...picture } = useSortingSource(archive, clip, {
    isWanted: isActive && focused,
    kept,
    playbackMs,
  });
  const group = groups.find(({ clips }) => clips.includes(reading));
  const isSuggested = reading.evidence === 'log' || reading.evidence === 'lit';
  const why = join(isSuggested && t('bulk.suggested'), group && evidence(group));
  // The words of its row in the list. They open a video because of them, and only the answer below settles it. After
  // "Suggested", which is about the climb.
  const hints = { send: t('bulk.possibleSend'), check: t('bulk.checkFinish') };
  const hint = reading.hint && hints[reading.hint];
  const length = formatClock(kept ? kept.end - kept.start : seconds);
  const offered = isTrimOffered && t('bulk.trimAvailable', { time: length });
  const about = trim ? t('bulk.trimmedLength', { time: length }) : offered;
  const matching = loading ? t('bulk.matching') : null;
  const page = useSortingParts({
    ...picture,
    climb: useClimbWords(project),
    line: project ? boardOf(project) : (matching ?? whenOf(clip)),
    note: join(project || matching ? whenOf(clip) : null, why, hint, about),
    leading: review.isAlone ? 'close' : 'back',
    step: { index: ordered.indexOf(reading) + 1, total: ordered.length },
    sound,
    menu: useSortingMenu({ review, reading, isActive }),
    part: finish,
    answer: clip.outcome,
    guess: outcome,
    onAnswer: (given) => isActive && review.mark(given),
    isOff: busy || !!clip.missing,
    onUndo: review.canUndo ? review.undo : null,
    onClimb: () => review.chooseFor([clip.id]),
    onClose: review.back,
    above,
  });
  return (
    <ClipPage
      key={[trim?.startMs, trim?.endMs, clip.version, clip.sourceRevision, playbackMs].join(':')}
      page={page}
      watchable={watchable}
      notice={notice}
      seconds={kept ? kept.end - kept.start : seconds}
      start={start}
      isActive={isActive}
      isCovered={isCovered}
      turns={turns}
      onLeave={(at) => review.remember((kept?.start ?? 0) + at, clip)}
    />
  );
}
