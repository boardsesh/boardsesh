import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { noteHeight } from './review-metrics';

const ACTION_HEIGHT = 44;

type ActionProps = { label: string; disabled: boolean; onPress: () => void; testID?: string };

function ReviewAction({ label, disabled, onPress, testID = 'review-endings' }: ActionProps) {
  return (
    <PressableSurface
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      style={styles.action}
      testID={testID}
    >
      <Text variant="headline" color={disabled ? colors.secondaryLabel : colors.accent}>
        {label}
      </Text>
    </PressableSurface>
  );
}

/** As many lines as the longest note wraps to, all on top of each other, so another note never moves the list. */
function NoteRoom() {
  const { t } = useTranslation('video');
  const some = { checked: 10, total: 20 };
  const notes = [
    t('bulk.scanNote'),
    t('bulk.suggestTrimsNote'),
    t('bulk.scanInterrupted', some),
    t('bulk.photosSkipped', { number: 10 }),
    t('bulk.scanCloud', { number: 10 }),
    t('bulk.scanTiming', { number: 10 }),
    t('cloud.full'),
    t('cloud.offline'),
    t('cloud.onData'),
    t('cloud.getting', { number: 10, total: 20 }),
  ];
  return notes.map((note) => (
    <View
      key={note}
      style={styles.noteRoom}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="note-room"
    >
      <Text variant="footnote">{note}</Text>
    </View>
  ));
}

export type CheckWords = { actions: readonly ActionProps[]; note: string | null };

/**
 * The block over the first pile. It is as high whatever it says, and also when it says nothing if `keepsRoom`. Without
 * that, a note alone or nothing at all takes what it needs.
 */
export function CheckPanel({ actions, note, keepsRoom }: CheckWords & { keepsRoom: boolean }) {
  const { fontScale } = useWindowDimensions();
  const isFixed = keepsRoom || actions.length > 0;
  if (!isFixed && !note) {
    return null;
  }
  return (
    <View
      style={[styles.panel, isFixed && { minHeight: ACTION_HEIGHT + spacing[1] + noteHeight(fontScale) }]}
      testID="review-check"
    >
      {actions.length ? (
        <View style={styles.actions}>
          {actions.map((action) => (
            <ReviewAction key={action.label} {...action} />
          ))}
        </View>
      ) : null}
      <View style={styles.notes}>
        {isFixed ? <NoteRoom /> : null}
        {note ? (
          <Text
            variant="footnote"
            numeric
            color={colors.secondaryLabel}
            accessibilityLiveRegion="polite"
            style={styles.note}
          >
            {note}
          </Text>
        ) : null}
      </View>
      {isFixed && !actions.length ? <View style={styles.noAction} /> : null}
    </View>
  );
}

/**
 * One thing to do and one line about it, as tall before a check as after it. A check that runs comes first, then the
 * videos whose label needs a look, then the ones in iCloud, then a new check and the trims. Neither of those two can do
 * anything with a video that is not on the phone, and a check that nobody starts would keep iCloud out of sight.
 */
export function ReviewEndings({
  scan,
  open,
  single,
  hasOpen,
  cloud = null,
  turns,
  keepsRoom = false,
}: {
  scan: EndingScan;
  open: (id: string) => void;
  single: boolean;
  /** A video still has no label. Without one there are no sends to find, only trims. */
  hasOpen: boolean;
  /** What there is to do about the videos in iCloud. */
  cloud?: CheckWords | null;
  turns?: CheckWords;
  /** Keeps its height also when there is nothing left to say. */
  keepsRoom?: boolean;
}) {
  const { t } = useTranslation('video');
  const { running, enabled, checked, total, skipped, likely, uncertain, hints, trims } = scan;
  const singleId = single ? trims?.offered.keys().next().value : undefined;
  const isCut = !!singleId && !!trims?.selected.has(singleId);
  const canApply = singleId ? !isCut : (trims?.remaining ?? 0) > 0;
  const done = !running && checked + skipped === total;
  const start = () => void scan.start();

  const nextStep = (): ActionProps | null => {
    if (running) {
      return { label: t('bulk.stopScan', { checked, total }), disabled: false, onPress: scan.stop };
    }
    if (!done) {
      const find = single ? t('bulk.scanOne') : t('bulk.scan');
      const first = hasOpen ? find : t('bulk.suggestTrims');
      return { label: scan.interrupted ? t('bulk.retryScan') : first, disabled: !enabled, onPress: start };
    }
    // Labels come first, then trims. A row or the player leads to whatever is not up here.
    const likelyId = likely[0]?.id;
    if (hasOpen && likelyId) {
      const label = single ? t('bulk.watchEnding') : t('bulk.watchSends', { count: likely.length });
      return { label, disabled: !enabled, onPress: () => open(likelyId) };
    }
    if (hasOpen && uncertain) {
      return { label: t('bulk.checkFinish'), disabled: !enabled, onPress: () => open(uncertain.id) };
    }
    if (trims && canApply) {
      return {
        label: single ? t('bulk.useTrim') : t('bulk.useTrims', { number: trims.remaining }),
        disabled: !enabled,
        onPress: singleId ? () => trims.choose(singleId, true) : trims.apply,
      };
    }
    if (skipped > 0) {
      return { label: t('bulk.retryScan'), disabled: !enabled, onPress: start };
    }
    if (trims && trims.selected.size > 0) {
      return {
        label: single ? t('bulk.undoTrim') : t('bulk.undoTrims', { number: trims.selected.size }),
        disabled: !enabled,
        onPress: singleId ? () => trims.choose(singleId, false) : trims.clear,
      };
    }
    const replayId = hints.keys().next().value;
    return hasOpen && replayId
      ? { label: t('bulk.watchEnding'), disabled: !enabled, onPress: () => open(replayId) }
      : null;
  };

  const about = (): string | null => {
    if (scan.cooling) {
      return t('bulk.scanCooling', { checked, total });
    }
    if (scan.interrupted) {
      return t('bulk.scanInterrupted', { checked, total });
    }
    if (!done) {
      return hasOpen ? t('bulk.scanNote') : t('bulk.suggestTrimsNote');
    }
    if (skipped > 0) {
      const reasons = new Set(scan.skipReasons.values());
      if (reasons.size === 1 && reasons.has('cloud')) {
        return t('bulk.scanCloud', { number: skipped });
      }
      if (reasons.size === 1 && reasons.has('duration')) {
        return t('bulk.scanTiming', { number: skipped });
      }
      return t('bulk.photosSkipped', { number: skipped });
    }
    if (trims && !canApply && trims.selected.size > 0) {
      return single ? null : t('bulk.previewTrims');
    }
    if (checked === 0) {
      return null;
    }
    if (!hasOpen) {
      return trims ? null : t('bulk.noTrims');
    }
    const previews = [...hints.values()].filter((hint) => hint.loop).length;
    if (previews === 0) {
      return t('bulk.noEndings');
    }
    return single ? t('bulk.endingFound') : t('bulk.endingsFound', { number: previews, total: checked });
  };

  const needsLook = done && hasOpen && (likely.length > 0 || !!uncertain);
  if (cloud && !running && !needsLook) {
    return <CheckPanel {...cloud} keepsRoom={keepsRoom} />;
  }
  const step = nextStep();
  const actions = step ? [step] : [];
  if (!running && turns) {
    actions.push(...turns.actions);
  }
  // The two checks finish independently. Keep both results, including empty checks and retries.
  const note = [about(), !running && turns?.note].filter(Boolean).join('\n');
  return <CheckPanel actions={actions} note={note} keepsRoom={keepsRoom} />;
}

const ignore = () => {};
/** A check that nobody started, which is how every import arrives. */
export const untouchedScan: EndingScan = {
  running: false,
  isRunning: () => false,
  start: async () => {},
  stop: ignore,
  enabled: true,
  interrupted: false,
  cooling: false,
  trims: undefined,
  hints: new Map(),
  defaults: new Map(),
  likely: [],
  uncertain: undefined,
  checked: 0,
  total: 1,
  skipped: 0,
  skipReasons: new Map(),
};

/** The room of the check while there is nothing to check yet: the panel itself, unseen, so the two can't differ. */
export function EndingsRoom() {
  return (
    <View
      style={styles.room}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="endings-room"
    >
      <ReviewEndings scan={untouchedScan} open={ignore} single={false} hasOpen />
    </View>
  );
}

const styles = StyleSheet.create({
  room: { opacity: 0 },
  // In line with the headings above and below it.
  panel: { paddingTop: spacing[1], paddingHorizontal: spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6] },
  action: { minHeight: ACTION_HEIGHT, justifyContent: 'center', alignSelf: 'flex-start' },
  noAction: { height: ACTION_HEIGHT },
  notes: { flexDirection: 'row', alignItems: 'flex-start' },
  // Takes no width, so the next one starts at the same place.
  noteRoom: { width: '100%', marginRight: '-100%', opacity: 0 },
  note: { width: '100%' },
});
