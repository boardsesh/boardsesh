import { memo, useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { announceQueued } from '../../lib/announce-queued';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

type ReelStepProps = {
  number: number;
  title: string;
  /** What to do, or that it is being done. */
  line: string;
  /** What came of the last tap. It takes the line's place, and is read out. */
  news?: string | null;
  failed?: boolean;
  /** Another step reads out the same news. */
  quiet?: boolean;
  /** What a tap opens: the reel, outside the app, or the picker. */
  opens: 'reel' | 'picker';
  done: boolean;
  busy?: boolean;
  /** Another step has to finish first. */
  disabled?: boolean;
  onPress: () => void;
  testID: string;
};

/** One of the numbered steps in "Compare with this reel". A finished one can be tapped again. */
export const ReelStep = memo(function ReelStep({
  number,
  title,
  line,
  news = null,
  failed = false,
  quiet = false,
  opens,
  done,
  busy = false,
  disabled = false,
  onPress,
  testID,
}: ReelStepProps) {
  const { systemColors, selection } = useTheme();
  useEffect(() => {
    // Android reads the line itself, as a live region.
    if (news && !quiet && Platform.OS === 'ios') {
      announceQueued(`${title}. ${news}`);
    }
  }, [title, news, quiet]);
  const shown = news ?? line;
  const isNews = !quiet && (busy || news !== null);
  return (
    <PressableSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${number}. ${title}. ${shown}`}
      accessibilityState={{ busy, checked: done || undefined }}
      onPress={onPress}
      // The one that is loading stays bright: it says what we are waiting for.
      disabled={disabled && !busy}
      feedback="opacity"
      style={insetGroupedRowStyles.row}
    >
      <View style={insetGroupedRowStyles.leading}>
        <View style={[styles.number, { backgroundColor: systemColors.fill }]}>
          {done ? (
            <Icon name="check.small" size={15} color={selection.checkmark} />
          ) : (
            <Text variant="subheadline" emphasized maxFontSizeMultiplier={1.2}>
              {number}
            </Text>
          )}
        </View>
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body">{title}</Text>
        <Text
          variant="subheadline"
          color={failed ? systemColors.error : systemColors.secondaryLabel}
          accessibilityLiveRegion={isNews ? 'polite' : 'none'}
        >
          {shown}
        </Text>
      </View>
      {busy ? <ActivityIndicator size="small" /> : null}
      {!busy && opens === 'reel' ? <Icon name="open.external" size={16} color={systemColors.tertiaryLabel} /> : null}
      {!busy && opens === 'picker' ? <NavigationChevron /> : null}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  number: {
    width: 30,
    height: 30,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
