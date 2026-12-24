import { useTranslation } from 'react-i18next';
import { STICKER_SHOWS } from '@boardsesh/video-edit';
import { EditorChip } from './EditorChip';
import { EditorIconButton } from './EditorIconButton';
import { EditorHint, EditorRow } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { useStickerNames } from './use-sticker-names';

/** The second row: when the chosen sticker shows, and taking it off. Without one it says what to do. */
export function ChosenRow({ tools, hint }: { tools: EditorTools; hint: string }) {
  const { t } = useTranslation('video');
  const { shows } = useStickerNames();
  const { chosen, setShow, openRow, remove } = tools;
  if (!chosen) {
    return <EditorHint>{hint}</EditorHint>;
  }
  return (
    <EditorRow
      choiceOf={t('editor.show')}
      after={
        <>
          <EditorIconButton icon="move" label={t('editor.adjust')} onPress={() => openRow('adjust')} />
          <EditorIconButton icon="delete" label={t('lineUp.remove')} isDestructive onPress={remove} />
        </>
      }
    >
      {STICKER_SHOWS.map((show) => (
        <EditorChip
          key={show}
          label={shows[show]}
          isPicked={chosen.content.show === show}
          onPress={() => setShow(show)}
        />
      ))}
    </EditorRow>
  );
}
