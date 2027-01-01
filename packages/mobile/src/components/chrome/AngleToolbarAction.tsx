import { useTranslation } from 'react-i18next';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { canAdjustBoardAngle } from '../../lib/boards/can-adjust-board-angle';
import { AngleToolbarActionView } from './AngleToolbarActionView';
import { BoardAnglePicker } from './BoardAnglePicker';

/**
 * The one-tap "40°" toolbar button and its picker, on the Liquid Glass Climbs
 * and Discover chromes. Renders nothing for a fixed-angle board or none. Speaks
 * the angle, and shows it in the Large Content Viewer where the capped label
 * can't grow.
 */
export function AngleToolbarAction({ onPickerOpenChange }: { onPickerOpenChange?: (open: boolean) => void } = {}) {
  const { t } = useTranslation('session');
  const { data: activeBoard } = useActiveBoard();
  if (!canAdjustBoardAngle(activeBoard)) {
    return null;
  }
  const spokenLabel = t('mobile.angleSelector.buttonAria', { angle: activeBoard.angle });

  return (
    <BoardAnglePicker onOpenChange={onPickerOpenChange}>
      {(open) => <AngleToolbarActionView angle={activeBoard.angle} accessibilityLabel={spokenLabel} onPress={open} />}
    </BoardAnglePicker>
  );
}
