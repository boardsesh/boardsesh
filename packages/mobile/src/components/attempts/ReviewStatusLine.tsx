import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { statusSlotHeight } from './review-metrics';

type Props = {
  title: string;
  detail: string;
  /** The detail says who can see these. */
  isPrivate?: boolean;
};

type DetailProps = Pick<Props, 'detail' | 'isPrivate'>;

function Detail({ detail, isPrivate }: DetailProps) {
  return (
    <View style={styles.detail}>
      {isPrivate ? <Icon name="lock" color={colors.secondaryLabel} size={14} /> : null}
      <Text variant="footnote" color={colors.secondaryLabel} style={styles.words}>
        {detail}
      </Text>
    </View>
  );
}

/**
 * As many lines as the longest detail wraps to. They all lie on top of each other, so the words can change without
 * moving the list.
 */
function DetailRoom() {
  const { t } = useTranslation('video');
  const details: DetailProps[] = [
    { detail: t('bulk.private'), isPrivate: true },
    { detail: t('bulk.readyRest', { count: 10 }) },
    { detail: t('bulk.saveNoneHint') },
    { detail: t('bulk.scanningSave') },
  ];
  return details.map((each) => (
    <View
      key={each.detail}
      style={styles.room}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="status-room"
    >
      <Detail {...each} />
    </View>
  ));
}

/** The one line over the review, from the picker to the save. Everything under it keeps its place. */
export function ReviewStatusLine({ title, detail, isPrivate = false }: Props) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={[styles.status, { minHeight: statusSlotHeight(fontScale) }]} testID="review-status">
      <Text variant="headline" numeric color={colors.label} accessibilityLiveRegion="polite">
        {title}
      </Text>
      <View style={styles.details}>
        <DetailRoom />
        <View style={styles.shown}>
          <Detail detail={detail} isPrivate={isPrivate} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { gap: spacing[1], paddingTop: spacing[2], paddingHorizontal: spacing[1] },
  details: { flexDirection: 'row', alignItems: 'flex-start' },
  // Takes no width, so the next one starts at the same place.
  room: { width: '100%', marginRight: '-100%', opacity: 0 },
  shown: { width: '100%' },
  detail: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  words: { flexShrink: 1 },
});
