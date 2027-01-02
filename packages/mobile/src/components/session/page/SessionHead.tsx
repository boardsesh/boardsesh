import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type ColorValue, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { MIN_TOUCH_TARGET } from '../../../theme/touch-target';
import { Icon } from '../../Icon';
import { Text } from '../../Text';
import { HEAD_PILL_GAP } from './HeadPill';

/** Quieter than the title, and still easy to read on the light. */
const QUIET_ON_DARK = 'rgba(255,255,255,0.8)';

export type SessionHeadProps = {
  /** The header over the page, status bar included. */
  headerHeight: number;
  title: string;
  /** The board, and the gym when the viewer may know it. */
  place: string;
  /** When it was and how long it took. */
  when: string;
  workout: { text: string; spoken: string } | null;
  sends: number;
  flashes: number;
  tries: number;
  /** Null when the page shows the hardest send itself. */
  hardest: string | null;
  /** Who climbed, and what the viewer can do. */
  children: ReactNode;
  /** Where the title ends, for the bar that takes it over. */
  onTitleEnd?: (bottom: number) => void;
};

/** What the session was: its name, where and when, its numbers and its people. */
export function SessionHead({
  headerHeight,
  title,
  place,
  when,
  workout,
  sends,
  flashes,
  tries,
  hardest,
  children,
  onTitleEnd,
}: SessionHeadProps) {
  const { t } = useTranslation('session');
  const { systemColors, colorScheme } = useTheme();
  const quiet = colorScheme === 'dark' ? QUIET_ON_DARK : systemColors.label;
  const onTitle = ({ nativeEvent: { layout } }: LayoutChangeEvent) => onTitleEnd?.(layout.y + layout.height);
  return (
    <View style={[styles.head, { paddingTop: headerHeight + spacing[2] }]}>
      <Text variant="largeTitle" emphasized accessibilityRole="header" onLayout={onTitle}>
        {title}
      </Text>
      {place ? (
        <Text variant="headline" style={styles.place}>
          {place}
        </Text>
      ) : null}
      <Text variant="subheadline" color={quiet} style={styles.when}>
        {when}
      </Text>
      {workout ? (
        <View style={styles.workout}>
          <Icon name="repeat" size={14} color={quiet} />
          <Text variant="subheadline" color={quiet} accessibilityLabel={workout.spoken} style={styles.shrink}>
            {workout.text}
          </Text>
        </View>
      ) : null}
      <View style={styles.numbers}>
        <Figure value={sends} label={t('mobile.sessionPage.sends', { count: sends })} quiet={quiet} />
        <Figure value={flashes} label={t('mobile.sessionPage.flashes', { count: flashes })} quiet={quiet} />
        <Figure value={tries} label={t('mobile.sessionPage.tries', { count: tries })} quiet={quiet} />
        {hardest ? <Figure value={hardest} label={t('mobile.sessionPage.hardest')} quiet={quiet} /> : null}
      </View>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

function Figure({ value, label, quiet }: { value: number | string; label: string; quiet: ColorValue }) {
  return (
    <View accessible accessibilityLabel={`${value} ${label}`}>
      <Text variant="title2" emphasized numeric>
        {value}
      </Text>
      <Text variant="footnote" color={quiet}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: spacing[4], paddingBottom: spacing[5] },
  place: { marginTop: 2 },
  when: { marginTop: 1 },
  workout: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  shrink: { flexShrink: 1 },
  numbers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing[6],
    rowGap: spacing[2],
    marginTop: spacing[3],
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: HEAD_PILL_GAP,
    marginTop: spacing[3],
    minHeight: MIN_TOUCH_TARGET,
  },
});
