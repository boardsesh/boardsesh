import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { SheetTopBar } from '../SheetTopBar';
import { useReviewText } from './review-text';
import type { VideoReview } from './use-video-review';

/** The way out on the left, the one thing that commits on the right. */
export function ReviewTopBar({ review }: { review: VideoReview }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { whenOf } = useReviewText();
  const { place, busy, count, clips, reading, index, ordered, isAlone } = review;
  const close = { kind: 'close', onPress: review.back, disabled: busy } as const;
  const back = { kind: 'back', onPress: review.back, disabled: busy } as const;

  if (place.screen === 'play' && reading) {
    const action = review.changeTrim ?? review.checkSingle;
    const trimLabel = review.trimmed ? t('bulk.undoTrim') : t('bulk.useTrim');
    return (
      <SheetTopBar
        title={
          ordered.length > 1 ? t('bulk.position', { index: index + 1, total: ordered.length }) : whenOf(reading.clip)
        }
        subtitle={ordered.length > 1 ? whenOf(reading.clip) : undefined}
        leading={isAlone ? close : back}
        trailing={
          action && {
            label: review.changeTrim ? trimLabel : t('bulk.scanOne'),
            kind: 'forward',
            disabled: busy,
            onPress: action,
            testID: 'review-video-action',
          }
        }
      />
    );
  }
  if (place.screen === 'saved') {
    // No answer helps a video whose file is gone.
    const rest = clips.filter(({ missing }) => !missing).length;
    return (
      <SheetTopBar
        title=""
        leading={rest ? close : undefined}
        trailing={{
          label: rest ? t('bulk.labelRest', { count: rest }) : common('actions.done'),
          kind: 'forward',
          prominent: true,
          onPress: rest ? review.showList : review.back,
          disabled: busy,
          testID: 'review-continue',
        }}
      />
    );
  }
  // Until the list is up there is nothing to add to or to save, also when some of it is here already.
  const hasList = clips.length > 0 && !review.arrival;
  // The intro and the frame before it have this title too, so it changes once: when the videos are here.
  const isImport = review.arrival !== null && review.arrival.step !== 'matching';
  const isOff = busy || review.isReading || !!review.endings?.running || !count;
  return (
    <SheetTopBar
      title={isImport ? t('attempts.import') : t('bulk.title')}
      leading={close}
      trailingAccessory={
        hasList ? (
          <View style={styles.actions}>
            {review.canUndo ? (
              <ChromeIconButton
                icon="undo"
                role="action"
                onPress={review.undo}
                disabled={busy}
                accessibilityLabel={t('bulk.undo')}
                testID="review-undo"
              />
            ) : null}
            <ChromeIconButton
              icon="plus"
              role="action"
              onPress={review.add}
              disabled={!review.canAdd}
              accessibilityLabel={t('bulk.more')}
              testID="review-add"
            />
          </View>
        ) : undefined
      }
      trailing={
        hasList
          ? {
              // A count, so `forward`: a confirm would show only a tick.
              label: count ? t('bulk.save', { number: count }) : t('bulk.saveNone'),
              kind: 'forward',
              prominent: true,
              onPress: review.finish,
              disabled: isOff,
              accessibilityHint: count ? t('bulk.saveHint') : t('bulk.saveNoneHint'),
              testID: 'save-reviewed-videos',
            }
          : undefined
      }
    />
  );
}

const styles = StyleSheet.create({ actions: { flexDirection: 'row', gap: spacing[2] } });
