import { EditorStep, type EditorStepProps } from './EditorStep';
import { useLoggedTries } from './use-logged-tries';

/** The editor with what the logbook knows about this climb. */
export function VideoEditor(props: Omit<EditorStepProps, 'tries' | 'opensOn' | 'onStickerShown' | 'onStickerFailed'>) {
  return <EditorStep {...props} tries={useLoggedTries(props.target.climb)} />;
}
