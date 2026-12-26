import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useTranslation } from 'react-i18next';
import { Alert, StyleSheet, View } from 'react-native';
import type { ReviewCandidate } from '../../lib/attempts/use-review-matches';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { TransportButton } from '../video-compare/TransportButton';
import type { VideoReview } from './use-video-review';

type Props = { review: VideoReview; suggestion?: ReviewCandidate | null; loading: boolean };

export function ReviewTrack({ review, suggestion, loading }: Props) {
  const { t, i18n } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const { clip, busy, canAdd } = review;
  const project = clip.project ?? suggestion?.project;
  const title = project ? project.climbName || session('detail.unknownClimb') : t('bulk.choose');
  const board =
    project &&
    t('share.board', { board: getLayoutDisplayName(project.boardName, project.layoutId), angle: project.angle });
  const detail = [
    board,
    project?.isMirror && t('attempts.mirror'),
    project?.tickUuid && !suggestion && t('attempts.linked'),
  ]
    .filter(Boolean)
    .join(' · ');
  const waiting = loading && !project ? t('share.loading') : undefined;
  const time = getCachedDateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const wall = suggestion?.wallAt && t('bulk.wall', { time: time.format(suggestion.wallAt) });
  const evidence = suggestion?.tickAt ? t('bulk.logged', { time: time.format(suggestion.tickAt) }) : wall;
  const caption = suggestion ? [t('bulk.suggested'), evidence].filter(Boolean).join(' · ') : waiting;

  const remove = () =>
    Alert.alert(t('bulk.remove'), t('bulk.original'), [
      { text: common('actions.cancel'), style: 'cancel' },
      { text: common('actions.delete'), style: 'destructive', onPress: review.remove },
    ]);
  return (
    <View style={styles.row}>
      <PressableSurface
        style={styles.details}
        accessibilityLabel={[caption, title, detail].filter(Boolean).join(', ')}
        accessibilityHint={t('share.title')}
        disabled={busy}
        testID="review-choose-climb"
        onPress={() => review.navigate('choose')}
      >
        {caption ? (
          <Text variant="footnote" emphasized color={colors.secondaryLabel}>
            {caption}
          </Text>
        ) : null}
        <View style={styles.title}>
          <Text variant="title1" emphasized color={colors.label} style={styles.titleText} numberOfLines={2}>
            {title}
          </Text>
          <Icon name="chevron.right" size={16} weight="semibold" color={colors.secondaryLabel} />
        </View>
        {detail ? (
          <Text variant="subheadline" color={colors.secondaryLabel}>
            {detail}
          </Text>
        ) : null}
      </PressableSurface>
      <View style={styles.actions}>
        {review.canUndo ? (
          <TransportButton label={t('bulk.undo')} icon="undo" target={48} disabled={busy} onPress={review.undo} />
        ) : null}
        <TransportButton
          label={t('bulk.skip')}
          icon="skip.next.fill"
          target={48}
          disabled={busy}
          onPress={review.skip}
        />
        <AppMenu
          iconName="more"
          iconAppearance="plain"
          iconColor={colors.label}
          anchorSize={48}
          accessibilityLabel={t('editor.more')}
          actions={[
            { label: t('bulk.more'), systemIcon: 'plus', disabled: !canAdd },
            { label: t('bulk.remove'), destructive: true, systemIcon: 'trash', disabled: busy, dividerBefore: true },
          ]}
          onSelectIndex={(index) => {
            if (!busy) {
              if (index === 0) {
                review.add();
              } else if (index === 1) {
                remove();
              }
            }
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', minHeight: 92 },
  details: {
    flexGrow: 1,
    flexBasis: 156,
    justifyContent: 'center',
    gap: spacing[1] / 2,
    minHeight: 52,
    paddingVertical: spacing[2],
  },
  title: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  titleText: { flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', marginRight: -spacing[2] },
});
