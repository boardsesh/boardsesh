import { AccessibilityInfo } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Sticker } from '@boardsesh/video-edit';
import type { IconName } from '../icon-map';
import { HoldButton } from '../video-compare/HoldButton';
import { GHOST_NUDGES, type GhostNudge } from '../video-compare/place-ghost';
import { useNudgeNames } from '../video-compare/use-nudge-names';
import { EditorIconButton } from './EditorIconButton';
import { EditorRow } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { useSpokenPlace } from './use-spoken-place';

const ICONS: Record<GhostNudge, IconName> = {
  left: 'arrow.left',
  right: 'arrow.right',
  up: 'arrow.up',
  down: 'arrow.down',
  bigger: 'plus',
  smaller: 'minus',
  turnLeft: 'turn.left',
  turnRight: 'turn.right',
};

/** Everything two fingers do, as buttons: move, size and turn the chosen sticker. Holding one runs on. */
export function AdjustRow({ sticker, tools }: { sticker: Sticker; tools: EditorTools }) {
  const { t } = useTranslation('video');
  const names = useNudgeNames();
  const spokenPlace = useSpokenPlace();
  const { stageActions, openRow } = tools;
  const step = (nudge: GhostNudge) => {
    const nudged = stageActions.nudge(sticker.id, nudge);
    if (nudged) {
      AccessibilityInfo.announceForAccessibility(spokenPlace(nudged.content.place));
    }
  };
  return (
    <EditorRow
      before={<EditorIconButton icon="chevron.left" label={t('editor.back')} onPress={() => openRow('pick')} />}
    >
      {GHOST_NUDGES.map((nudge) => (
        <HoldButton key={nudge} icon={ICONS[nudge]} label={names[nudge]} onStep={() => step(nudge)} />
      ))}
    </EditorRow>
  );
}
