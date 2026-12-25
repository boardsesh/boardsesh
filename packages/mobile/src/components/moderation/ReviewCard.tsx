import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { TFunction } from 'i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { AppMenu, type AppMenuAction } from '../AppMenu';
import { Text } from '../Text';
import type { ReviewState } from './use-queue-decisions';

export type ReviewCardChoice = { action: AppMenuAction; run: () => void };

/** Stops them from posting videos, or lets them again. Under a line, because it answers no report. */
export const postingAction = (t: TFunction<'video'>, name: string, isStopped: boolean): AppMenuAction =>
  isStopped
    ? { label: t('review.allow', { name }), systemIcon: 'person.crop.circle.badge.checkmark', dividerBefore: true }
    : { label: t('review.stop', { name }), systemIcon: 'nosign', destructive: true, dividerBefore: true };

type ReviewCardProps = {
  /** What is on the card, as it was read. A menu opened on something else decides nothing. */
  readAs: string;
  state: ReviewState;
  /** Something on the card is being saved. */
  isWorking: boolean;
  /** What the "Decide" menu has, in this order. Memoize it. */
  choices: readonly ReviewCardChoice[];
  children: ReactNode;
};

/**
 * The card of one thing that waits for an admin, around what the queue has to say about it. A session replay
 * shows words as they are, so it gets none of this: who reported whom, and what for.
 */
export function ReviewCard({ readAs, state, isWorking, choices, children }: ReviewCardProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const actions = useMemo(() => choices.map(({ action }) => action), [choices]);
  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      <PostHogMaskView style={styles.about}>{children}</PostHogMaskView>
      {state === 'changed' || state === 'failed' ? (
        <Text accessibilityRole="alert" color={state === 'failed' ? systemColors.error : undefined}>
          {state === 'failed' ? t('review.failed') : t('review.changed')}
        </Text>
      ) : null}
      <View style={styles.foot}>
        {isWorking ? <ActivityIndicator /> : null}
        <AppMenu
          label={t('review.decide')}
          menuKey={readAs}
          actions={actions}
          onSelectIndex={(index) => choices[index]?.run()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing[4],
    padding: spacing[4],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    gap: spacing[3],
  },
  about: { gap: spacing[3] },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing[2] },
});
