import { memo, useCallback, useMemo } from 'react';
import { FlatList, Platform, StyleSheet, useWindowDimensions, View, type ListRenderItemInfo } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { textFontScale } from '../../theme/dynamic-type';
import { borderRadius, spacing } from '../../theme/tokens';
import { CrewRing, CREW_RING_NAME_GAP, CREW_RING_SIZE, type CrewRingState } from './CrewRing';
import type { CrewRingItem } from './crew-rings';

const RING_SPACING = spacing[3];
/** A cell grows with the name under it, but the row still shows that it goes on. */
const MAX_CELL_SCALE = 1.6;
const NAME_LINE_HEIGHT = 16;
const PLACEHOLDERS = ['ring-1', 'ring-2', 'ring-3', 'ring-4', 'ring-5'];

const keyExtractor = ({ userId }: CrewRingItem) => userId;
const stateOf = (item: CrewRingItem): CrewRingState => {
  if (item.kind === 'live') {
    return 'live';
  }
  return item.newCount > 0 ? 'new' : 'seen';
};

function Gap() {
  return <View style={styles.gap} />;
}

type CrewRingsRowProps = {
  rings: readonly CrewRingItem[];
  /** Still circles in the place of the rings that are on their way. */
  isHoldingPlace?: boolean;
  onPress: (userId: string) => void;
};

/** The crew rings at the top of Home. Draws nothing without anybody in it. */
export const CrewRingsRow = memo(function CrewRingsRow({ rings, isHoldingPlace = false, onPress }: CrewRingsRowProps) {
  const { t } = useTranslation('common');
  const { fontScale } = useWindowDimensions();
  const { width, height } = useMemo(() => {
    const nameScale = textFontScale('caption1', fontScale, Platform.OS);
    return {
      width: Math.round(CREW_RING_SIZE * Math.min(Math.max(nameScale, 1), MAX_CELL_SCALE)),
      height: CREW_RING_SIZE + CREW_RING_NAME_GAP + Math.ceil(NAME_LINE_HEIGHT * nameScale),
    };
  }, [fontScale]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<CrewRingItem>) => (
      <CrewRing
        userId={item.userId}
        name={item.displayName}
        avatarUrl={item.avatarUrl}
        state={stateOf(item)}
        newCount={item.kind === 'video' ? item.newCount : 0}
        isOwnSession={item.kind === 'live' && item.session.viewerIsMember}
        width={width}
        onPress={onPress}
      />
    ),
    [width, onPress],
  );
  const getItemLayout = useCallback(
    (_items: ArrayLike<CrewRingItem> | null | undefined, index: number) => ({
      length: width,
      offset: spacing[4] + (width + RING_SPACING) * index,
      index,
    }),
    [width],
  );

  if (rings.length === 0) {
    return isHoldingPlace ? <Placeholder width={width} height={height} /> : null;
  }
  return (
    <View
      accessibilityRole="list"
      // The row has no title on screen, so a screen reader gets the section's name from here.
      accessibilityLabel={t('mobile.settings.homeSections.sections.rings')}
      style={styles.section}
      testID="home-crew-rings"
    >
      <FlatList
        horizontal
        data={rings}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemLayout={getItemLayout}
        ItemSeparatorComponent={Gap}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        style={{ minHeight: height }}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={3}
      />
    </View>
  );
});

function Placeholder({ width, height }: { width: number; height: number }) {
  const { systemColors } = useTheme();
  const fill = { backgroundColor: systemColors.fill };
  return (
    <View
      testID="home-crew-rings-loading"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.section, styles.placeholder]}
    >
      {PLACEHOLDERS.map((key) => (
        <View key={key} style={[styles.placeholderCell, { width, height }]}>
          <View style={[styles.placeholderRing, fill]} />
          <View style={[styles.placeholderName, fill]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingBottom: spacing[5] },
  content: { paddingHorizontal: spacing[4] },
  gap: { width: RING_SPACING },
  placeholder: { flexDirection: 'row', gap: RING_SPACING, paddingHorizontal: spacing[4], overflow: 'hidden' },
  placeholderCell: { alignItems: 'center' },
  placeholderRing: { width: CREW_RING_SIZE, height: CREW_RING_SIZE, borderRadius: borderRadius.full },
  placeholderName: { width: 44, height: 10, marginTop: CREW_RING_NAME_GAP + 3, borderRadius: borderRadius.full },
});
