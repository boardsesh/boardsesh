import { FlashList } from '@shopify/flash-list';
import { memo, useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { storyColors as colors } from '../story-player/story-palette';

const SIDE = 48;
const keyOf = (id: string) => id;

type RenderStill = (clipId: string) => ReactNode;
type CellProps = {
  id: string;
  index: number;
  total: number;
  isShown: boolean;
  renderStill: RenderStill;
  onShow: (id: string) => void;
};

const StripCell = memo(function StripCell({ id, index, total, isShown, renderStill, onShow }: CellProps) {
  const { t } = useTranslation('video');
  return (
    <PressableSurface
      onPress={() => onShow(id)}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={t('check.showVideo', { index: index + 1, total })}
      accessibilityState={{ selected: isShown }}
      style={[styles.cell, { borderColor: isShown ? colors.accent : 'transparent' }]}
    >
      {renderStill(id)}
    </PressableSurface>
  );
});

type Props = {
  ids: readonly string[];
  shown: string;
  /** Stable. */
  renderStill: RenderStill;
  /** Stable. */
  onShow: (id: string) => void;
};

/** The videos that one answer is for, to look at each of them first. */
export const VideoStrip = memo(function VideoStrip({ ids, shown, renderStill, onShow }: Props) {
  const total = ids.length;
  const renderItem = useCallback(
    ({ item, index }: { item: string; index: number }) => (
      <StripCell
        id={item}
        index={index}
        total={total}
        isShown={item === shown}
        renderStill={renderStill}
        onShow={onShow}
      />
    ),
    [total, shown, renderStill, onShow],
  );
  return (
    <View style={styles.strip}>
      <FlashList
        horizontal
        data={ids}
        renderItem={renderItem}
        keyExtractor={keyOf}
        extraData={shown}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  strip: { height: SIDE + 4 + spacing[2] },
  content: { paddingHorizontal: spacing[4] },
  cell: {
    width: SIDE + 4,
    height: SIDE + 4,
    marginRight: spacing[1],
    borderWidth: 2,
    borderRadius: borderRadius.md + 2,
    overflow: 'hidden',
  },
});
