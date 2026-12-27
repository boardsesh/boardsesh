import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { TEXT_LOOKS, type TextLook } from '@boardsesh/video-edit';
import { EditorChip } from './EditorChip';
import { TEXT_LOOK } from './StickerArt';

/** Three looks that can be read on any video. They go by the colour of the letters, and violet by what is behind them. */
export function LookChips({ look, onPick }: { look: TextLook; onPick: (look: TextLook) => void }) {
  const { t } = useTranslation('video');
  const names: Record<TextLook, string> = {
    white: t('editor.white'),
    black: t('editor.black'),
    violet: t('editor.violet'),
  };
  return TEXT_LOOKS.map((each) => (
    <EditorChip
      key={each}
      label={names[each]}
      leading={<View style={[styles.sample, { backgroundColor: SAMPLE[each] }]} />}
      isPicked={each === look}
      onPress={() => onPick(each)}
    />
  ));
}

/** White letters, white behind black letters would look the same as a dot: each shows what stands out. */
const SAMPLE: Record<TextLook, string> = {
  white: TEXT_LOOK.white.ink,
  black: TEXT_LOOK.black.ink,
  violet: TEXT_LOOK.violet.ground,
};

const styles = StyleSheet.create({
  sample: { width: 16, height: 16, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.6)' },
});
