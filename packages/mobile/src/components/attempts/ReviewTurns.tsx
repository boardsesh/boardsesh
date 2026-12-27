import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { splitAt, turnKey, turnLoop, turnRanges, type TurnBreak } from '../../lib/attempts/turns';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatMoment } from '../video-compare/format-clock';
import { useTurnReview, type TurnProps } from './use-turn-review';
import { ReviewPlayer } from './ReviewPlayer';

type Selection = { index: number; edge?: number; cue?: number; version: number };
type Session = ReturnType<typeof useTurnReview>;

export function ReviewTurns(props: TurnProps) {
  const { t } = useTranslation('video');
  const session = useTurnReview(props);
  const { progress, scanning } = session;
  return (
    <>
      <SheetTopBar
        title={t('turns.title')}
        leading={{ kind: 'back', accessibilityLabel: t('turns.back'), onPress: props.back, disabled: !!progress }}
        trailing={
          session.added.size && !progress
            ? {
                label: t('turns.review'),
                kind: 'forward',
                onPress: props.onReview,
              }
            : undefined
        }
      />
      {scanning ? (
        <View style={styles.wait}>
          <ActivityIndicator color={colors.accent} />
          <Text color={colors.label} accessibilityLiveRegion="polite">
            {t('turns.finding')}
          </Text>
          <Button
            title={t('turns.stop')}
            variant="tonal"
            onPress={() => {
              session.stop();
              props.back();
            }}
          />
        </View>
      ) : (
        <TurnEditor {...props} session={session} />
      )}
    </>
  );
}

function TurnEditor({ archive, clip, focused, session }: TurnProps & { session: Session }) {
  const { t } = useTranslation('video');
  const reduced = useReducedMotion();
  const { progress, suggestions, added, error } = session;
  const [breaks, setBreaks] = useState(suggestions);
  const [selection, setSelection] = useState<Selection>({ index: 0, version: 0 });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [tooShort, setTooShort] = useState(false);
  const [control, setControl] = useState<{ pauseAt: () => number }>();
  const { index, cue, version } = selection;
  const ranges = turnRanges(breaks, clip.durationMs);
  const current = ranges[index];
  const key = turnKey(current);
  const chosen = ranges.filter((range) => selected.has(turnKey(range)) && !added.has(turnKey(range)));
  const last = ranges.length - 1;
  const edge = selection.edge ?? Math.min(index, last - 1);
  const mark = breaks[edge];
  const position = t('turns.part', { index: index + 1, total: ranges.length });
  const time = formatMoment(current.startMs / 1000) + ' – ' + formatMoment(current.endMs / 1000);
  const show = (next: number, at?: number) => {
    setTooShort(false);
    setSelection({ index: next, edge: at === undefined ? undefined : edge, cue: at, version: version + 1 });
  };
  const update = (next: readonly TurnBreak[], nextIndex: number) => {
    // An earlier selection never authorises a different interval.
    const kept = turnRanges(next, clip.durationMs)
      .map(turnKey)
      .filter((id) => selected.has(id));
    setSelected(new Set(kept));
    setBreaks(next);
    show(nextIndex);
  };
  const split = () => {
    const here = control?.pauseAt();
    if (here === undefined) {
      return;
    }
    const next = splitAt(breaks, clip.durationMs, here);
    if (next) {
      update(next.breaks, next.index);
    } else {
      setTooShort(true);
    }
  };
  const toggle = () => {
    const next = new Set(selected);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    setSelected(next);
  };
  const select = selected.has(key) ? t('turns.selected') : t('turns.select');
  const label = added.has(key) ? t('turns.copied') : select;
  const instructions = error ? t('turns.manual') : t('turns.none');
  const preview = turnLoop(current, cue);
  const hasCuts = breaks.length > 0;
  if (progress) {
    return (
      <View style={styles.wait}>
        <ActivityIndicator color={colors.accent} />
        <Text color={colors.label} accessibilityLiveRegion="polite">
          {t('turns.copying', progress)}
        </Text>
        <Button variant="tonal" title={t('turns.stop')} onPress={session.stop} />
      </View>
    );
  }
  return (
    <ScrollView alwaysBounceVertical={false} contentContainerStyle={styles.editor}>
      <ReviewPlayer
        key={version}
        clip={clip}
        archive={archive}
        active={focused}
        initialTime={0}
        endingLoop={hasCuts ? preview : undefined}
        autoPlay={hasCuts && !reduced}
        onControl={setControl}
        turnRange={hasCuts ? turnLoop(current) : undefined}
        onTime={ignoreTime}
      />
      <View style={styles.row}>
        <Text color={colors.label} variant="headline" accessibilityLiveRegion="polite">
          {position}
        </Text>
        <Text color={colors.secondaryLabel} variant="subheadline">
          {time}
        </Text>
      </View>
      {hasCuts ? (
        <View style={styles.row}>
          <Button
            size="small"
            variant="text"
            title={t('turns.previous')}
            disabled={!index}
            onPress={() => show(index - 1)}
          />
          <Button
            size="small"
            variant={selected.has(key) ? 'filled' : 'tonal'}
            title={label}
            disabled={added.has(key)}
            onPress={toggle}
            testID="turn-select"
          />
          <Button
            size="small"
            variant="text"
            title={t('turns.next')}
            disabled={index === last}
            onPress={() => show(index + 1)}
          />
        </View>
      ) : null}
      {mark ? (
        <View style={styles.row}>
          <Button
            size="small"
            variant="tonal"
            title={t('turns.before')}
            onPress={() => show(edge, mark.before ?? mark.at)}
          />
          <Button
            size="small"
            variant="tonal"
            title={t('turns.after')}
            onPress={() => show(edge + 1, mark.after ?? mark.at)}
          />
          {cue !== undefined ? (
            <Button size="small" variant="text" title={t('turns.preview')} onPress={() => show(index)} />
          ) : null}
        </View>
      ) : null}
      {error && !hasCuts && !added.size ? (
        <>
          <Text color={colors.secondaryLabel} accessibilityRole="alert">
            {error === 'cooling' ? t('turns.cooling') : t('turns.failed')}
          </Text>
          <Button variant="tonal" title={t('turns.retry')} onPress={session.retry} />
        </>
      ) : null}
      <Text color={colors.secondaryLabel} variant="footnote">
        {hasCuts ? t('turns.found') : instructions}
      </Text>
      <View style={styles.row}>
        <Button variant="text" title={t('turns.split')} disabled={!control} onPress={split} testID="turn-split" />
        {index < last ? (
          <Button
            variant="text"
            title={t('turns.join')}
            onPress={() =>
              update(
                breaks.filter((_, i) => i !== index),
                index,
              )
            }
          />
        ) : null}
        {breaks !== suggestions && !error ? (
          <Button variant="text" title={t('turns.reset')} onPress={() => update(suggestions, 0)} />
        ) : null}
      </View>
      {tooShort ? (
        <Text color={colors.error} accessibilityRole="alert">
          {t('turns.short')}
        </Text>
      ) : null}
      {session.failed ? (
        <Text color={colors.error} accessibilityRole="alert">
          {t('turns.copyFailed')}
        </Text>
      ) : null}
      {hasCuts ? (
        <Button
          title={t('turns.copy', { number: chosen.length })}
          disabled={!chosen.length}
          onPress={() => void session.copy(chosen)}
          testID="turn-copy"
        />
      ) : null}
      <Text variant="footnote" color={colors.secondaryLabel}>
        {t('turns.original')}
      </Text>
    </ScrollView>
  );
}

// Only the original player owns the resume point.
const ignoreTime = () => {};
const styles = StyleSheet.create({
  editor: { flexGrow: 1, paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[4] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
});
