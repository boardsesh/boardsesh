import { useTranslation } from 'react-i18next';
import { showsFor } from '@boardsesh/video-edit';
import { EditorChip } from './EditorChip';
import { EditorIconButton } from './EditorIconButton';
import { EditorHint, EditorRow } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { useStickerNames } from './use-sticker-names';

type ChosenRowProps = {
  tools: EditorTools;
  hint: string;
  /** This build can put a picture before a video. */
  canOpen?: boolean;
};

/** The second row: when the chosen sticker shows, and taking it off. Without one it says what to do. */
export function ChosenRow({ tools, hint, canOpen = false }: ChosenRowProps) {
  const { t } = useTranslation('video');
  const { shows } = useStickerNames();
  const { chosen, isCard, setShow, openRow, remove } = tools;
  if (!chosen) {
    return <EditorHint>{hint}</EditorHint>;
  }
  return (
    <EditorRow
      choiceOf={t('editor.show')}
      after={
        <>
          {isCard ? null : (
            <EditorIconButton icon="move" label={t('editor.adjust')} onPress={() => openRow('adjust')} />
          )}
          <EditorIconButton icon="delete" label={t('lineUp.remove')} isDestructive onPress={remove} />
        </>
      }
    >
      {showsFor(chosen.kind)
        .filter((show) => canOpen || show !== 'before')
        .map((show) => (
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
