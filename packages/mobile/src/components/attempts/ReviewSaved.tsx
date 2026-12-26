import { brandColorsDark } from '@boardsesh/velvet-tokens';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';

type Props = { archive: Archive; count: number; covers: readonly ReviewClip[] };

export function ReviewSaved({ archive, count, covers }: Props) {
  const { t } = useTranslation('video');
  return (
    <ScrollView contentContainerStyle={styles.content} alwaysBounceVertical={false} testID="review-saved">
      <View style={styles.covers} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {covers
          .slice()
          .reverse()
          .map((clip, index) => {
            const place = index - (covers.length - 1) / 2;
            return (
              <View
                key={clip.id}
                style={[styles.paper, { transform: [{ translateX: place * 36 }, { rotate: place * 12 + 'deg' }] }]}
              >
                <AttemptStill
                  archive={archive}
                  attempt={{ ...clip, coverMs: Math.floor(clip.durationMs / 2), local: !clip.missing }}
                  style={styles.poster}
                />
              </View>
            );
          })}
      </View>
      <View style={styles.message}>
        <Icon name="tick.fill" size={28} color={brandColorsDark.success} />
        <Text variant="title1" emphasized accessibilityRole="alert" color={colors.label} style={styles.center}>
          {t('bulk.saved', { number: count })}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[8], padding: spacing[5] },
  covers: { width: 210, height: 190, alignItems: 'center', justifyContent: 'center' },
  paper: { position: 'absolute', padding: 2, backgroundColor: colors.card, borderRadius: borderRadius.lg },
  poster: { width: 124, height: 164, borderRadius: borderRadius.lg },
  message: { alignItems: 'center', gap: spacing[2] },
  center: { textAlign: 'center' },
});
