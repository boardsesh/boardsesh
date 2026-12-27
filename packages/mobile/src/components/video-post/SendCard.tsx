import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { coverTime, cropOf } from '@boardsesh/video-edit';
import { StyleSheet, View } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isSameFile, type ApprovedSend, type QueuedSend, type SkipReason } from '../../lib/video-post/send-batch';
import type { Audience } from './audience';
import { useShortAudience } from './use-short-audience';
import { borderRadius, spacing } from '../../theme/tokens';
import { CardActionRow } from '../CardActionRow';
import { Text } from '../Text';
import { AttemptStill } from '../attempts/AttemptStill';
import { storyColors as colors } from '../story-player/story-palette';
import { formatMoment } from '../video-compare/format-clock';

// Each archive write reads back fresh rows. Pass the scalar fields separately
// so React.memo can skip all recordings whose contents stayed the same.
type Props = Attempt & {
  archive: Archive;
  receipt?: QueuedSend;
  queued?: QueuedSend;
  chosen?: ApprovedSend;
  /** Who can watch it, and so what its log allows right now. */
  who?: Audience;
  needsReview: boolean;
  occupied: boolean;
  running: boolean;
  skipped?: SkipReason;
  review: (attempt: Attempt, chosen?: ApprovedSend, queued?: QueuedSend) => void;
  remove: (id: string) => void;
};

// A catalog read wraps the same Photos item in a fresh object. Compare its
// private identity without passing the Photos address to React as a key.
function sameCard(before: Props, after: Props) {
  const keys = Object.keys(before) as (keyof Props)[];
  return (
    keys.length === Object.keys(after).length &&
    keys.every(
      (key) =>
        Object.is(before[key], after[key]) || (key === 'libraryItem' && before.libraryItem?.matches(after.libraryItem)),
    )
  );
}

function SendCardView({
  archive,
  receipt,
  queued,
  chosen,
  who,
  needsReview,
  occupied,
  skipped,
  running,
  review,
  remove,
  ...item
}: Props) {
  const { t } = useTranslation('video');
  const audiences = useShortAudience();
  const isNewLog = chosen?.log.uuid === null;
  const whySkipped = () => {
    if (typeof skipped === 'object') {
      return skipped.words;
    }
    return {
      changed: t('post.changed'),
      'not-cropped': t('post.notCropped'),
      other: t('sendBatch.skipped'),
    }[skipped ?? 'other'];
  };
  const edit = receipt?.edit ?? chosen?.edit;
  const source = receipt?.attempt ?? item;
  const showCover = !receipt || isSameFile(source, item);
  const trim = edit && [formatMoment(edit.trim.startMs / 1000), formatMoment(edit.trim.endMs / 1000)].join(' – ');
  const { angle, isMirror } = receipt?.on.target.climb ?? item;
  const title = [source.climbName, source.boardName, angle + '°', isMirror && t('attempts.mirror')]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        {showCover ? (
          <AttemptStill
            archive={archive}
            attempt={edit ? { ...item, coverMs: coverTime(edit) } : item}
            focus={edit && cropOf(edit, source.width / source.height)}
            style={styles.poster}
          />
        ) : null}
        <View style={styles.words}>
          <Text variant="headline" color={colors.label}>
            {title}
          </Text>
          <Text variant="footnote" color={colors.secondaryLabel}>
            {t('sendBatch.take', { number: source.attemptNumber })}
          </Text>
          {edit ? (
            <Text variant="footnote" color={colors.label}>
              {trim} · {edit.muted ? t('post.soundOff') : t('post.soundOn')}
            </Text>
          ) : null}
          {chosen && who && !needsReview ? (
            <Text variant="footnote" color={colors.secondaryLabel}>
              {[isNewLog && t('log.new'), audiences[who]].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {needsReview ? (
            <Text variant="footnote" color={colors.error}>
              {t('sendBatch.logChanged')}
            </Text>
          ) : null}
          {skipped && !needsReview ? (
            <Text variant="footnote" color={colors.error}>
              {whySkipped()}
            </Text>
          ) : null}
        </View>
      </View>
      {receipt && !queued ? (
        <Text variant="footnote" color={colors.secondaryLabel}>
          {t('sendBatch.noLongerQueued')}
        </Text>
      ) : null}
      {occupied ? (
        <Text variant="footnote" color={colors.secondaryLabel}>
          {t('sendBatch.occupied')}
        </Text>
      ) : (
        <CardActionRow
          primary={{
            disabled: running || (!!receipt && !queued),
            variant: 'tonal',
            title: queued ? t('sendBatch.queued') : t('archivePublish.review'),
            onPress: () => review(item, chosen, queued),
            ignoreContainerSafeArea: true,
          }}
          secondary={
            chosen
              ? {
                  disabled: running,
                  title: t('sendBatch.remove'),
                  variant: 'text',
                  onPress: () => remove(item.id),
                  ignoreContainerSafeArea: true,
                }
              : undefined
          }
        />
      )}
    </View>
  );
}

export const SendCard = memo(SendCardView, sameCard);

const styles = StyleSheet.create({
  card: { padding: spacing[3], gap: spacing[2], borderRadius: borderRadius.xl, backgroundColor: colors.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1, gap: spacing[1] },
  poster: { width: 48, height: 68, borderRadius: borderRadius.md },
});
