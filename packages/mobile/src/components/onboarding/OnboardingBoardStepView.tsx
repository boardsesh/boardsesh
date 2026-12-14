import { useMemo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomActionBar, type BottomAction } from '../BottomActionBar';
import { Text } from '../Text';
import { ActivityIndicator } from '../ActivityIndicator';
import { useOnboardingBoardCopy } from '../../lib/onboarding/use-onboarding-copy';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

export type OnboardingBoardStepViewProps = {
  /** Body/subtext colour. */
  bodyColor: string;
  /** Opaque background under the reading text. */
  backgroundColor: string;
  /** The board row, already built; null when there are no boards to show. */
  carousel: ReactNode | null;
  /** The board list request is still in flight. */
  isLoading: boolean;
  /** Whether the offline engine can offer a download at all (platform gate). */
  offlineDownloadsEnabled: boolean;
  /** The offline hatch, or null when there is no dead end (the normal case). */
  onSkipUnusable: (() => void) | null;
  /** Hand off to the full /boards picker. */
  onFindBoard: () => void;
};

/**
 * The board step as drawn: the question, the board row, and the answers in the
 * bottom bar. Prop-driven so a story renders it; `OnboardingBoardStep` owns the
 * data and the back-button block.
 */
export function OnboardingBoardStepView({
  bodyColor,
  backgroundColor,
  carousel,
  isLoading,
  offlineDownloadsEnabled,
  onSkipUnusable,
  onFindBoard,
}: OnboardingBoardStepViewProps) {
  const copy = useOnboardingBoardCopy();
  const insets = useSafeAreaInsets();
  const { systemColors } = useTheme();
  const hasBoards = carousel !== null;

  // A decision screen, so its answers sit in large buttons at the bottom, in
  // thumb reach (owner decision; docs/mobile/mobile-sheets-vs-routes.md, "Where
  // actions go"). Finding a board leads: with boards on screen it is the way to
  // one that isn't listed, and with none, including a list that failed to load,
  // it is the only way forward. Never a dead end. The offline hatch is a decline
  // and only exists when nothing can be shown, so it follows as the quiet second
  // answer.
  const actions = useMemo<BottomAction[]>(() => {
    const findAction: BottomAction = {
      title: hasBoards ? copy.findAnother : copy.findFirst,
      onPress: onFindBoard,
      testID: 'onboarding-board-find',
    };
    if (!onSkipUnusable) {
      return [findAction];
    }
    return [findAction, { title: copy.offlineSkip, onPress: onSkipUnusable, testID: 'onboarding-board-skip' }];
  }, [hasBoards, copy.findAnother, copy.findFirst, copy.offlineSkip, onFindBoard, onSkipUnusable]);

  // The route hides the native header (a transparentModal) and the step has no
  // top bar, so the top padding keeps the title clear of the status bar. The
  // bottom bar adds the bottom safe area itself.
  return (
    <View style={[styles.root, { backgroundColor, paddingTop: insets.top }]} accessibilityViewIsModal>
      <ScrollView style={styles.root} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.copy}>
          <Text variant="title1">{copy.title}</Text>
          <Text variant="body" color={bodyColor} style={styles.description}>
            {copy.body}
          </Text>
        </View>

        {isLoading && !hasBoards ? (
          <View style={styles.spinner}>
            <ActivityIndicator />
          </View>
        ) : null}

        {hasBoards ? (
          <>
            {carousel}
            {offlineDownloadsEnabled ? (
              <View style={styles.copy}>
                <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.description}>
                  {copy.offlineHint}
                </Text>
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <BottomActionBar placement="screen" emphasis="first" actions={actions} testID="onboarding-board-actions" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  body: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: spacing[5],
    paddingVertical: spacing[5],
  },
  copy: {
    paddingHorizontal: spacing[5],
    gap: spacing[2],
  },
  description: {
    lineHeight: 20,
  },
  spinner: {
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
});
