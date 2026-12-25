import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { materialSurfaces } from '@boardsesh/velvet-tokens';
import { cardCorners } from '../../theme/tokens';

type StickerPreviewProps = {
  /** `beta` is the board, `text` the name and grade. */
  sticker: 'beta' | 'text';
  /** A PNG as a data URL. Undefined while it is on its way. */
  image: string | undefined;
  style?: StyleProp<ViewStyle>;
};

/** What Instagram gets on top of the video. Dark, because the stickers are drawn for one. */
export function StickerPreview({ sticker, image, style }: StickerPreviewProps) {
  const { t } = useTranslation('common');
  return (
    <View style={[styles.preview, sticker === 'beta' ? styles.board : styles.text, style]}>
      {image ? (
        <Image
          accessible
          accessibilityLabel={t('mobile.highlightShare.stickerPreview')}
          source={{ uri: image }}
          style={styles.image}
          resizeMode="contain"
        />
      ) : (
        <ActivityIndicator accessibilityLabel={t('mobile.highlightShare.loading')} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: {
    ...cardCorners,
    justifyContent: 'center',
    backgroundColor: materialSurfaces.dark.secondaryBackground,
  },
  board: { width: '36%', height: 112 },
  text: { height: 88 },
  image: { width: '100%', height: '100%' },
});
