import { brandColorsDark } from '@boardsesh/velvet-tokens';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReviewClip } from '../../lib/attempts/review';
import { videoOnClimb, type SavedPile } from '../../lib/attempts/saved-piles';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import { ClimbHeading, type ClimbHeadingProps } from './ClimbHeading';
import { useReviewText } from './review-text';

type Props = {
  archive: Archive;
  count: number;
  covers: readonly ReviewClip[];
  piles: readonly SavedPile[];
  /** Videos whose send was logged from here, on the climb they were on. */
  logged: ReadonlySet<string>;
  /** Piles whose log is open or being saved. */
  waiting: ReadonlySet<string>;
  /** Personal storage keeps a second copy. */
  isBackedUp: boolean;
  onOpen: (pile: SavedPile) => void;
  onLog: (pile: SavedPile, at: number) => void;
  /** Stories draw a climb without asking for it. */
  Heading?: ComponentType<ClimbHeadingProps>;
};

function Covers({ archive, covers }: Pick<Props, 'archive' | 'covers'>) {
  return (
    <View style={styles.covers} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {covers
        .slice()
        .reverse()
        .map((clip, index) => {
          const place = index - (covers.length - 1) / 2;
          return (
            <View
              key={clip.id}
              style={[styles.paper, { transform: [{ translateX: place * 24 }, { rotate: place * 12 + 'deg' }] }]}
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
  );
}

export function ReviewSavedView({
  archive,
  count,
  covers,
  piles,
  logged,
  waiting,
  isBackedUp,
  onOpen,
  onLog,
  Heading = ClimbHeading,
}: Props) {
  const { t } = useTranslation('video');
  const { join, angleOf, whenOf } = useReviewText();
  const { bottom } = useSafeAreaInsets();
  const missing = piles.filter(({ unloggedAt }) => unloggedAt !== null).length;
  // A send logged from here keeps its place, so the list does not jump under a thumb.
  const isLoggedHere = ({ clips }: SavedPile) => clips.some((clip) => logged.has(videoOnClimb(clip)));
  const isFirst = (pile: SavedPile) => pile.unloggedAt !== null || isLoggedHere(pile);
  const first = piles.filter(isFirst);
  const rows = [...first, ...piles.filter((pile) => !isFirst(pile))];
  const renderRow = ({ item: pile, index }: { item: SavedPile; index: number }) => {
    const { key, project, clips, unloggedAt } = pile;
    const detail = join(angleOf(project), t('bulk.videos', { count: clips.length }));
    return (
      <View style={[styles.row, index === first.length && index > 0 && styles.rest]} testID="saved-pile">
        <PressableSurface
          style={styles.climb}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityHint={t('bulk.openSaved')}
          onPress={() => onOpen(pile)}
          testID="open-saved-pile"
        >
          <Heading
            project={project}
            detail={detail}
            note={unloggedAt === null ? undefined : whenOf({ filmedMs: unloggedAt })}
          />
          {isLoggedHere(pile) ? (
            <View style={styles.logged}>
              <Icon name="tick.fill" size={16} color={brandColorsDark.success} />
              <Text variant="footnote" color={colors.secondaryLabel}>
                {t('attempts.linked')}
              </Text>
            </View>
          ) : null}
          {unloggedAt === null ? (
            <Icon name="chevron.right" size={16} weight="semibold" color={colors.secondaryLabel} />
          ) : null}
        </PressableSurface>
        {unloggedAt === null ? null : (
          <Button
            title={t('bulk.logSend')}
            accessibilityLabel={[t('bulk.logSend'), project.climbName].filter(Boolean).join(', ')}
            variant="tonal"
            onPress={() => onLog(pile, unloggedAt)}
            disabled={waiting.has(key)}
            testID="log-saved-send"
          />
        )}
      </View>
    );
  };
  return (
    <FlatList
      data={rows}
      renderItem={renderRow}
      keyExtractor={({ clips }) => clips[0].id}
      contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[4] }]}
      alwaysBounceVertical={false}
      testID="review-saved"
      ListHeaderComponent={
        <View style={styles.header}>
          <Covers archive={archive} covers={covers} />
          <View style={styles.message}>
            <Text variant="title1" emphasized accessibilityRole="alert" color={colors.label} style={styles.center}>
              {t('bulk.saved', { count })}
            </Text>
            {isBackedUp ? null : (
              <Text variant="subheadline" color={colors.secondaryLabel} style={styles.center}>
                {t('bulk.keepOriginals')}
              </Text>
            )}
          </View>
          {missing ? (
            <Text variant="headline" emphasized accessibilityRole="header" color={colors.label} style={styles.missing}>
              {t('bulk.unlogged', { count: missing })}
            </Text>
          ) : null}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[4], gap: spacing[2] },
  header: { gap: spacing[5], paddingBottom: spacing[2] },
  covers: { alignSelf: 'center', width: 160, height: 140, alignItems: 'center', justifyContent: 'center' },
  paper: { position: 'absolute', padding: 2, backgroundColor: colors.card, borderRadius: borderRadius.lg },
  poster: { width: 88, height: 116, borderRadius: borderRadius.lg },
  message: { alignItems: 'center', gap: spacing[2] },
  center: { textAlign: 'center' },
  missing: { marginTop: spacing[2], paddingHorizontal: spacing[1] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
    backgroundColor: colors.card,
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  rest: { marginTop: spacing[4] },
  climb: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  logged: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
});
