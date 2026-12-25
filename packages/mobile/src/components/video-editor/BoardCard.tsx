import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { toBoardName } from '@boardsesh/board-config';
import { DESIGN_FRAME } from '@boardsesh/video-edit';
import { textStyles } from '../../theme/typography';
import { HighlightBoardThumbnail } from '../highlight-share/HighlightBoardThumbnail';
import { coverRenderBox } from '../playlist/playlist-cover-layout';
import { storyColors } from '../story-player/story-palette';
import type { StickerClimb } from './sticker-climb';
import { ClimbName, GradeLine } from './StickerWords';

/** Clear of what Reels draws itself: about 13% at the top and 22% at the bottom. */
const TOP = 125;
const BOTTOM = 211;
const GAP = 16;
/** What two lines of name and the grade leave. The whole board always fits in it. */
const ROOM = { width: 500, height: 472 };

type BoardCardProps = {
  climb: StickerClimb;
  /** The board with its holds is on the screen, or it is not coming. */
  onShown?: () => void;
  onFailed?: () => void;
};

/**
 * What fills the screen before the video: the board the way the player draws it, with the name above it and the
 * grade below, never over it. In points of the design frame, like every sticker.
 */
export function BoardCard({ climb: { name, line, board }, onShown, onFailed }: BoardCardProps) {
  const size = useMemo(() => {
    const boardName = toBoardName(board?.highlight.boardType);
    return (board && boardName && coverRenderBox({ ...board.highlight, boardName }, ROOM.width, ROOM.height)) ?? ROOM;
  }, [board]);
  return board ? (
    <View style={styles.card}>
      <ClimbName name={name} style={styles.name} />
      <HighlightBoardThumbnail
        target={board.highlight}
        frames={board.frames}
        size={size}
        isFullSize
        cornerRadius={0}
        onArtDisplayed={onShown}
        onArtError={onFailed}
      />
      <GradeLine line={line} style={styles.line} />
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  card: {
    ...DESIGN_FRAME,
    alignItems: 'center',
    justifyContent: 'center',
    gap: GAP,
    paddingTop: TOP,
    paddingBottom: BOTTOM,
    paddingHorizontal: (DESIGN_FRAME.width - ROOM.width) / 2,
    backgroundColor: storyColors.ground,
  },
  name: { ...textStyles.largeTitle, width: '100%', textAlign: 'center' },
  line: { ...textStyles.title1, width: '100%', textAlign: 'center' },
});
