import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View } from 'react-native';
import type { Archive } from '../../lib/attempts/use-archive';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import { attemptDate } from './attempt-view';
import type { VideoReview } from './use-video-review';

export function ReviewSummary({ archive, review }: { archive: Archive; review: VideoReview }) {
  const { t, i18n } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { t: session } = useTranslation('session');
  const { clips, count, busy, saved } = review;
  const remaining = clips.length - count;
  const heading = remaining ? t('bulk.remaining', { number: remaining }) : t('bulk.ready');
  return (
    <>
      <FlatList
        data={clips}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <View style={styles.intro}>
            {saved ? (
              <Text variant="title2" accessibilityRole="alert" color={colors.accent}>
                {t('bulk.saved', { number: saved })}
              </Text>
            ) : null}
            {clips.length ? (
              <Text variant="title2" accessibilityRole="header" color={colors.label}>
                {heading}
              </Text>
            ) : null}
            <Text color={colors.secondaryLabel} variant="subheadline">
              {t('bulk.private')}
            </Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const name = item.project ? item.project.climbName || session('detail.unknownClimb') : t('bulk.choose');
          const project = item.project;
          const details =
            project &&
            [
              t('share.board', {
                board: getLayoutDisplayName(project.boardName, project.layoutId),
                angle: project.angle,
              }),
              project.isMirror && t('attempts.mirror'),
              project.tickUuid && t('attempts.linked'),
            ]
              .filter(Boolean)
              .join(' · ');
          const verdict = item.outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
          const outcome = item.outcome ? verdict : t('bulk.unreviewed');
          const status = item.missing ? t('attempts.missing') : outcome;
          const time = item.filmedMs ? attemptDate(item.filmedMs, i18n.language) : t('bulk.unknown');
          const label = [t('bulk.position', { index: index + 1, total: clips.length }), name, details, status, time]
            .filter(Boolean)
            .join(', ');
          return (
            <PressableSurface
              style={styles.row}
              accessibilityRole="button"
              accessibilityLabel={label}
              disabled={busy}
              onPress={() => review.watch(item.id)}
            >
              <AttemptStill
                archive={archive}
                compact
                attempt={{ ...item, coverMs: Math.floor(item.durationMs / 2), local: !item.missing }}
              />
              <View style={styles.words}>
                <Text variant="headline" color={colors.label}>
                  {name}
                </Text>
                <Text variant="footnote" color={colors.secondaryLabel}>
                  {[details, time].filter(Boolean).join('\n')}
                </Text>
              </View>
              <Text
                style={styles.status}
                variant="subheadline"
                color={item.project && item.outcome ? colors.label : colors.accent}
              >
                {status}
              </Text>
              <Icon name="chevron.right" size={16} color={colors.secondaryLabel} />
            </PressableSurface>
          );
        }}
      />
      <View style={styles.actions}>
        {review.canUndo ? (
          <Button title={t('bulk.undo')} variant="text" icon="undo" disabled={busy} onPress={review.undo} />
        ) : null}
        {count ? (
          <Button
            size="large"
            title={t('bulk.finish', { number: count })}
            disabled={busy}
            onPress={review.finish}
            testID="save-reviewed-videos"
          />
        ) : null}
        {!count && !!clips.length ? (
          <Button size="large" title={t('bulk.review')} disabled={busy} onPress={() => review.watch(clips[0].id)} />
        ) : null}
        {!clips.length ? (
          <Button size="large" title={common('actions.done')} disabled={busy} onPress={review.back} />
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  intro: { gap: spacing[2], padding: spacing[4] },
  row: {
    flexDirection: 'row',
    gap: spacing[3],
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
  },
  words: { flex: 1, gap: spacing[1] },
  status: { maxWidth: '29%', flexShrink: 1 },
  actions: { padding: spacing[3], gap: spacing[1] },
});
