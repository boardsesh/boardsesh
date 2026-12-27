import { useCallback, useMemo, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReviewClip } from '../../lib/attempts/review';
import { onePerClimb, videoOnClimb, type SavedPile } from '../../lib/attempts/saved-piles';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import { ClimbHeading, type ClimbHeadingProps } from './ClimbHeading';
import { SavedPileRow } from './SavedPileRow';
import { reviewStill } from './review-still';

type Props = {
  archive: Archive;
  count: number;
  /** How many the save left in the review. */
  left?: number;
  /** How many of them stay in the climber's photos. */
  linked: number;
  postAction?: ReactNode;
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
              <AttemptStill archive={archive} attempt={reviewStill(clip)} style={styles.poster} />
            </View>
          );
        })}
    </View>
  );
}

type Row = { pile: SavedPile; isLogged: boolean; isWaiting: boolean; isRest: boolean };
const rowKey = ({ pile }: Row) => pile.clips[0].id;

/**
 * What is left to log first. A send logged from here keeps its place, so the list does not jump under a thumb. The
 * rest has one row per climb and angle: a second log of it would look like the same row twice.
 */
function orderRows(piles: readonly SavedPile[], logged: ReadonlySet<string>, waiting: ReadonlySet<string>): Row[] {
  const rows = piles.map((pile) => ({
    pile,
    isLogged: pile.clips.some((clip) => logged.has(videoOnClimb(clip))),
    isWaiting: waiting.has(pile.key),
    isRest: false,
  }));
  const isFirst = ({ pile, isLogged }: (typeof rows)[number]) => pile.unloggedAt !== null || isLogged;
  const first = rows.filter(isFirst);
  const rest = onePerClimb(rows.filter((row) => !isFirst(row)).map(({ pile }) => pile));
  return [
    ...first,
    ...rest.map((pile, index) => ({
      pile,
      isLogged: false,
      isWaiting: false,
      isRest: index === 0 && first.length > 0,
    })),
  ];
}

export function ReviewSavedView({
  archive,
  count,
  left = 0,
  linked,
  covers,
  piles,
  logged,
  waiting,
  isBackedUp,
  onOpen,
  onLog,
  postAction,
  Heading = ClimbHeading,
}: Props) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const missing = piles.filter(({ unloggedAt }) => unloggedAt !== null).length;
  const staying = Platform.OS === 'android' ? t('linking.stayingAndroid') : t('linking.staying');
  const notes = [
    ...(linked ? [staying] : []),
    ...(count > linked && !isBackedUp ? [t('bulk.keepOriginals')] : []),
    ...(left ? [t('bulk.left', { count: left })] : []),
  ];
  const rows = useMemo(() => orderRows(piles, logged, waiting), [piles, logged, waiting]);
  const renderRow = useCallback(
    ({ item }: { item: Row }) => <SavedPileRow {...item} onOpen={onOpen} onLog={onLog} Heading={Heading} />,
    [onOpen, onLog, Heading],
  );
  return (
    <FlatList
      data={rows}
      renderItem={renderRow}
      keyExtractor={rowKey}
      contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[4] }]}
      alwaysBounceVertical={false}
      testID="review-saved"
      ListHeaderComponent={
        <View style={styles.header}>
          <Covers archive={archive} covers={covers} />
          <View style={styles.message}>
            <Text variant="title1" emphasized accessibilityRole="alert" color={colors.label} style={styles.center}>
              {linked ? t('linking.saved', { count }) : t('bulk.saved', { count })}
            </Text>
            {notes.map((note) => (
              <Text key={note} variant="subheadline" color={colors.secondaryLabel} style={styles.center}>
                {note}
              </Text>
            ))}
          </View>
          {postAction}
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
});
