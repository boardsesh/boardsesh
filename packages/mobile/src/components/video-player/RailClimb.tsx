import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { toBoardName } from '@boardsesh/board-config';
import { borderRadius } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import type { VideoClimb } from './use-video-climb';

const PICTURE = { width: 41, height: 49 };
const BORDER = 1.5;

type RailClimbProps = VideoClimb & {
  isMirror: boolean;
  onPress: () => void;
} & Pick<ComponentProps<typeof ClimbListThumbnail>, 'onArtDisplayed' | 'onArtError'>;

/**
 * The climb, lit on its board, at the end of the rail. A screen reader gets the line with its name instead:
 * that opens the same sheet, and one of them is enough.
 */
export function RailClimb({ climb, board, isMirror, onPress, onArtDisplayed, onArtError }: RailClimbProps) {
  const boardName = toBoardName(board.boardName);
  if (!boardName) {
    return null;
  }
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <PressableSurface onPress={onPress} feedback="opacity" hitSlop={8} accessible={false} style={styles.picture}>
        <ClimbListThumbnail
          climbUuid={climb.uuid}
          frames={climb.frames}
          boardName={boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          mirrored={isMirror}
          size={PICTURE}
          cornerRadius={borderRadius.md - BORDER}
          placeholderColor="#111"
          onArtDisplayed={onArtDisplayed}
          onArtError={onArtError}
        />
      </PressableSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: {
    borderWidth: BORDER,
    borderColor: storyColors.progress,
    borderRadius: borderRadius.md,
    backgroundColor: '#111',
    overflow: 'hidden',
  },
});
