import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardPickSection, BoardPickSource } from '../../lib/boards/use-activate-board';
import { ShelfSection } from '../ShelfHeader';
import { GymBoardCovers } from './GymBoardCovers';
import type { PickerGymRow } from './use-picker-gym-row';

type GymRowPick = {
  pickSource: Extract<BoardPickSource, 'gym_walls'>;
  section: Extract<BoardPickSection, 'gym_row'>;
  position: number;
};

/** The picker's first row: this gym's boards, side by side. */
export function PickerGymRowSection({
  row: { gymUuid, gymName, covers, isLoading, holdsHeight },
  onPick,
  onSeeGym,
}: {
  row: PickerGymRow;
  onPick: (board: UserBoard, pick: GymRowPick) => void;
  onSeeGym: (gymUuid: string) => void;
}) {
  const { t } = useTranslation('boards');
  const onSelect = useCallback(
    (board: UserBoard, position: number) => onPick(board, { pickSource: 'gym_walls', section: 'gym_row', position }),
    [onPick],
  );
  const seeGym = useMemo(
    () =>
      gymName
        ? {
            label: t('mobile.gyms.seeGym'),
            accessibilityLabel: t('mobile.gyms.seeGymAria', { gym: gymName }),
            onPress: () => onSeeGym(gymUuid),
          }
        : undefined,
    [t, gymName, gymUuid, onSeeGym],
  );
  return (
    <ShelfSection
      title={gymName ? t('mobile.inRange.atGym', { gym: gymName }) : t('mobile.addWizard.gymBoardsLoading')}
      action={seeGym}
      testID="picker-gym-row"
    >
      <GymBoardCovers covers={covers} isLoading={isLoading} holdsHeight={holdsHeight} onSelect={onSelect} />
    </ShelfSection>
  );
}
