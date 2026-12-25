import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { AppMenu, type AppMenuAction } from '../AppMenu';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { ReportLines } from '../moderation/ReportLines';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { useClimberReviewWords } from './use-climber-review-words';

const AVATAR_SIZE = 44;

/** Keep them stable: every card draws again when one changes. */
export type ClimberReviewActions = {
  onOpenProfile: (item: ClimberReviewItem) => void;
  onDealtWith: (item: ClimberReviewItem) => void;
  onNothingToDo: (item: ClimberReviewItem) => void;
  onSetPosting: (item: ClimberReviewItem, allowed: boolean) => void;
};

type ClimberReviewCardProps = ClimberReviewActions & {
  item: ClimberReviewItem;
  state: ReviewState;
  isOffline: boolean;
  /** Whether this one can post is being changed. */
  isChangingPosting: boolean;
  /** It is being changed for somebody, and that goes one at a time. */
  isPostingLocked: boolean;
};

/** One climber who waits for an admin: who they are, who says what about them, and what to do. */
export const ClimberReviewCard = memo(function ClimberReviewCard({
  item,
  state,
  isOffline,
  isChangingPosting,
  isPostingLocked,
  onOpenProfile,
  onDealtWith,
  onNothingToDo,
  onSetPosting,
}: ClimberReviewCardProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { systemColors } = useTheme();
  const words = useClimberReviewWords();
  const { climber, reports, waitingReports, waitingSince, postingStopped } = item;
  const name = climber.displayName?.trim() || t('compare.climber');
  const isWorking = state === 'working' || isChangingPosting;
  const isLocked = isOffline || isWorking;
  const choices = useMemo<{ action: AppMenuAction; run: () => void }[]>(() => {
    const posting = postingStopped
      ? { label: t('review.allow', { name }), systemIcon: 'person.crop.circle.badge.checkmark' }
      : { label: t('review.stop', { name }), systemIcon: 'nosign', destructive: true };
    return [
      {
        action: { label: words.decision('DEALT_WITH'), systemIcon: 'checkmark.circle', disabled: isLocked },
        run: () => onDealtWith(item),
      },
      {
        action: { label: words.decision('NOTHING_TO_DO'), systemIcon: 'minus.circle', disabled: isLocked },
        run: () => onNothingToDo(item),
      },
      {
        action: { ...posting, dividerBefore: true, disabled: isLocked || isPostingLocked },
        run: () => onSetPosting(item, postingStopped),
      },
    ];
  }, [t, words, item, name, postingStopped, isLocked, isPostingLocked, onDealtWith, onNothingToDo, onSetPosting]);
  const actions = useMemo(() => choices.map(({ action }) => action), [choices]);
  const secondary = systemColors.secondaryLabel;

  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      <PressableSurface
        onPress={() => onOpenProfile(item)}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={common('mobile.avatar.viewProfile', { name })}
        style={styles.climber}
      >
        <Avatar uri={climber.avatarUrl} name={climber.displayName} size={AVATAR_SIZE} />
        <Text variant="headline" style={styles.name}>
          {name}
        </Text>
        <Icon name="chevron.right" size={14} color={systemColors.tertiaryLabel} />
      </PressableSurface>
      <View style={styles.about}>
        <Text variant="footnote" color={secondary}>
          {t('review.count', { count: waitingReports })}
        </Text>
        <Text variant="footnote" color={secondary}>
          {t('review.since', { when: formatRelativeTime(waitingSince) })}
        </Text>
        {postingStopped ? <Text variant="footnote">{t('review.stopped', { name })}</Text> : null}
      </View>
      {reports.map((report) => (
        <ReportLines
          key={report.id}
          report={report}
          reason={words.reported(report.reason)}
          outcome={report.outcome && words.decision(report.outcome)}
          more={words.sinceThen(report)}
          adminNote={report.adminNote}
        />
      ))}
      {state === 'changed' || state === 'failed' ? (
        <Text accessibilityRole="alert" color={state === 'failed' ? systemColors.error : undefined}>
          {state === 'failed' ? t('review.failed') : t('review.changed')}
        </Text>
      ) : null}
      <View style={styles.foot}>
        {isWorking ? <ActivityIndicator /> : null}
        <AppMenu label={t('review.decide')} actions={actions} onSelectIndex={(index) => choices[index]?.run()} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing[4],
    padding: spacing[4],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    gap: spacing[3],
  },
  climber: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  name: { flex: 1 },
  about: { gap: spacing[1] },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing[2] },
});
