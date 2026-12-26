import { useTranslation } from 'react-i18next';
import type { EditorTab } from '../../lib/video-edit/editor-tabs';
import { EditorStep, type EditorStepProps } from './EditorStep';

/** No cover: Instagram picks its own. */
const TABS: readonly EditorTab[] = ['trim', 'stickers', 'text', 'layout'];

export type InstagramEditorViewProps = Omit<EditorStepProps, 'tabs' | 'heading' | 'onDone'> & {
  onShare: () => void;
  onLeave: () => void;
};

/** The copy for Instagram, with stickers, text and layout on it. It starts with the trim and the crop from Post. */
export function InstagramEditorView({ onShare, onLeave, ...editor }: InstagramEditorViewProps) {
  const { t } = useTranslation('video');
  return (
    <EditorStep
      {...editor}
      tabs={TABS}
      heading={{
        title: 'Instagram',
        trailing: { kind: 'send', label: t('yours.share'), prominent: true, onPress: onShare },
      }}
      onDone={onLeave}
    />
  );
}
