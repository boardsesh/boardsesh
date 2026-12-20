import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { WallControlButton } from '../play-drawer/WallControlButton';
import type { WallControlAction } from '../play-drawer/wall-control';
import { useBoardConnectionState } from '../ble/use-board-connection-state';
import { useBulbDriveTap } from '../queue-control/bar-bulb-tap';
import { phoneDrivesTheWall } from '../queue-control/bulb-drive-cue';
import { hapticMedium } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { resolveCreateWallControl, type CreateWallControlInput } from './create-wall-control';

type CreateWallButtonProps = {
  /** Everything the model needs but the drive, which this view reads itself. */
  input: Omit<CreateWallControlInput, 'driving'>;
  /** The model's tap (`resolveCreateWallTap` decides what it runs). */
  onTap: (action: WallControlAction) => void;
  /** The board sheet, while this phone holds the link (`model.longPress`). */
  onLongPress: () => void;
};

/**
 * Put on board in the creator: the player's full-width wall button under the
 * brush chips (`resolveCreateWallControl`). While this phone drives the wall, a
 * tap stops driving and keeps the link, as every bulb does (owner, 2026-11-03;
 * `useBulbDriveTap`), and the button says so.
 */
export const CreateWallButton = memo(function CreateWallButton({ input, onTap, onLongPress }: CreateWallButtonProps) {
  const { inAppBoardConnection, localConnected, ledless } = useBoardConnectionState();
  const { driving, takeTap } = useBulbDriveTap({
    drivesTheWall: phoneDrivesTheWall({ inAppBoardConnection, localConnected, ledless }),
    linked: localConnected,
    control: 'create_climb',
  });
  const { lights, explicitSlots, connected, pending, puttingUp, pressAction, onWall, hasClimb } = input;
  const model = useMemo(
    () =>
      resolveCreateWallControl({
        lights,
        explicitSlots,
        connected,
        pending,
        puttingUp,
        pressAction,
        onWall,
        hasClimb,
        driving,
      }),
    [lights, explicitSlots, connected, pending, puttingUp, pressAction, onWall, hasClimb, driving],
  );
  const { tapAction } = model;
  const handlePress = useCallback(() => {
    // A stop buzzes light on its own; a dropped tap (just after a stop) does nothing.
    if (takeTap()) {
      return;
    }
    if (tapAction === 'noop') {
      return;
    }
    hapticMedium();
    onTap(tapAction);
  }, [takeTap, tapAction, onTap]);
  return (
    <View style={styles.row} testID="create-wall-button">
      <WallControlButton model={model} onPress={handlePress} onLongPress={onLongPress} />
    </View>
  );
});

const styles = StyleSheet.create({
  // The brush row's side inset, so the button lines up under the chips. The 8dp
  // gap is the board budget's (`create-drawer-layout.ts`, Put on board row).
  row: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
});
