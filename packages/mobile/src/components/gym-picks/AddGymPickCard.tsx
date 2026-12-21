import { memo, useCallback, useContext, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { selectByVariant } from '../../theme/variants/select-by-variant';
import { borderRadius } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import {
  PLAYLIST_CARD_ART,
  PLAYLIST_CARD_ART_GAP,
  PLAYLIST_CARD_TEXT_GAP,
  PLAYLIST_CARD_TITLE_LINES,
  playlistCardTitleVariant,
  type PlaylistCardSize,
} from '../playlist/playlist-card-layout';
import { PlaylistShelfTextContext } from '../playlist/playlist-card-text-context';

/** The + glyph's share of the card's side. */
const GLYPH_SHARE = 0.3;

export type AddGymPickCardProps = {
  size: PlaylistCardSize;
  onPress: () => void;
};

/**
 * Staff's "Pick a list" card at the end of the "New here?" shelf: a playlist
 * card's size, corners and title slot, with a violet + on the card surface in
 * place of a cover. Climbers never see it.
 */
export const AddGymPickCard = memo(function AddGymPickCard({ size, onPress }: AddGymPickCardProps) {
  const { t } = useTranslation('boards');
  const { variant, systemColors, m3SurfaceContainers } = useTheme();
  const shelfText = useContext(PlaylistShelfTextContext);
  const art = PLAYLIST_CARD_ART[size];
  // Same corner rule as `PlaylistCoverArt`, so the + card lines up with the covers beside it.
  const frame = useMemo(
    () => [
      styles.art,
      { width: art, height: art, borderRadius: art >= 80 ? borderRadius.xl : borderRadius.lg },
      selectByVariant(variant, {
        liquidGlass: { backgroundColor: systemColors.secondaryBackground },
        material: { backgroundColor: m3SurfaceContainers.high },
      }),
    ],
    [art, variant, systemColors.secondaryBackground, m3SurfaceContainers.high],
  );
  const cardStyle = useMemo(() => [styles.card, { width: art }], [art]);
  const label = t('mobile.gymPicks.addCard');
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={cardStyle}
      testID="gym-picks-add-card"
    >
      <View style={frame}>
        <Icon name="plus" size={Math.round(art * GLYPH_SHARE)} color={systemColors.accent} />
      </View>
      <View style={styles.text}>
        <Text
          variant={playlistCardTitleVariant(size)}
          emphasized
          numberOfLines={shelfText?.titleLines ?? PLAYLIST_CARD_TITLE_LINES}
        >
          {label}
        </Text>
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  card: { gap: PLAYLIST_CARD_ART_GAP },
  art: { alignItems: 'center', justifyContent: 'center' },
  text: { gap: PLAYLIST_CARD_TEXT_GAP },
});
