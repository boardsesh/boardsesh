import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { MOST_STICKERS, stickersOf, TEXT_LOOKS, type TextLook, type VideoEdit } from '@boardsesh/video-edit';
import { AdjustRow } from './AdjustRow';
import { ChosenRow } from './ChosenRow';
import { EditorChip } from './EditorChip';
import { EditorRow } from './EditorRow';
import { TEXT_LOOK } from './StickerArt';
import type { EditorTools } from './use-editor-tools';
import { useLookNames } from './use-look-names';

/** Words on the video: writing them, and how they look. */
export function TextPanel({ edit, tools }: { edit: VideoEdit; tools: EditorTools }) {
  const { t } = useTranslation('video');
  const { chosen, row, write, setLook } = tools;
  if (row === 'adjust' && chosen) {
    return (
      <>
        <AdjustRow sticker={chosen} tools={tools} />
        <ChosenRow tools={tools} hint="" />
      </>
    );
  }
  const hasText = stickersOf(edit).some(({ kind }) => kind === 'text');
  const isFull = edit.layers.length >= MOST_STICKERS;
  const hint = () => {
    if (isFull) {
      return t('editor.full');
    }
    return hasText ? t('editor.tapToChange') : t('editor.textHint');
  };
  return (
    <>
      {chosen?.kind === 'text' ? (
        <EditorRow before={<EditorChip label={t('editor.changeText')} icon="edit" onPress={write} />}>
          <LookChips look={chosen.content.look} onPick={setLook} />
        </EditorRow>
      ) : (
        <EditorRow>
          <EditorChip label={t('editor.addText')} icon="plus" disabled={isFull} onPress={write} />
        </EditorRow>
      )}
      <ChosenRow tools={tools} hint={hint()} />
    </>
  );
}

/** Three looks that can be read on any video. */
export function LookChips({ look, onPick }: { look: TextLook; onPick: (look: TextLook) => void }) {
  const names = useLookNames();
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
