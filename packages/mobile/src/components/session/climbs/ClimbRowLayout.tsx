import type { RenderBoardConfig } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { renderBoardToPlaylistConfig } from '../../../lib/playlists/board-details-for-playlist';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { ROW_BODY_END } from '../../climb-later/ClimbLaterBookmarkView';
import { Text } from '../../Text';
import { workoutRowStacks } from '../workout/workout-layout';

const BOARD = { width: 76, height: 84 } as const;
/** A climb nobody did stands back behind the ones they did. */
const SKIPPED_OPACITY = 0.45;

/** What a log and a climb of a workout both know of the climb. */
export type DrawnClimb = {
  climbUuid: string;
  frames?: string | null;
  boardType?: string | null;
  layoutId?: number | null;
  renderBoard?: RenderBoardConfig | null;
  isMirror?: boolean;
};

type ClimbRowBoardProps = {
  climb: DrawnClimb;
  isSkipped?: boolean;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** One whole climb on its board, with nothing over it. A board we can't draw leaves its place empty. */
export const ClimbRowBoard = memo(function ClimbRowBoard({
  climb,
  isSkipped = false,
  Thumbnail = ClimbListThumbnail,
}: ClimbRowBoardProps) {
  const { systemColors } = useTheme();
  const { climbUuid, frames, boardType, layoutId, renderBoard, isMirror } = climb;
  const board = frames && boardType ? renderBoardToPlaylistConfig(boardType, layoutId, renderBoard) : null;
  return board && frames ? (
    <View style={isSkipped ? styles.skipped : null}>
      <Thumbnail
        climbUuid={climbUuid}
        frames={frames}
        boardName={board.boardName}
        layoutId={board.layoutId}
        sizeId={board.sizeId}
        setIds={board.setIds.join(',')}
        mirrored={isMirror ?? false}
        size={BOARD}
      />
    </View>
  ) : (
    <View style={[styles.noBoard, { backgroundColor: systemColors.fill }, isSkipped && styles.skipped]} />
  );
});

type ClimbRowBodyProps = {
  board: ReactNode;
  name: string;
  grade: ReactNode;
  isSkipped?: boolean;
  children: ReactNode;
};

/** The climb beside its board: its name and grade, then whatever came of it. */
export function ClimbRowBody({ board, name, grade, isSkipped = false, children }: ClimbRowBodyProps) {
  const isStacked = workoutRowStacks(useWindowDimensions().fontScale);
  return (
    <>
      {board}
      <View style={styles.words}>
        {/* The name gives way, never the grade. In large text the grade goes under it. */}
        <View style={[styles.name, isStacked && styles.nameStacked]}>
          <Text
            variant="headline"
            tone={isSkipped ? 'secondary' : undefined}
            numberOfLines={isStacked ? 3 : 1}
            style={styles.shrink}
          >
            {name}
          </Text>
          {grade}
        </View>
        {children}
      </View>
    </>
  );
}

/**
 * A row: the climb, then its stills and its bookmark. Those stand beside the climb's press area and not in it,
 * because on Android a tap on them would open the climb as well.
 */
export function ClimbRowFrame({
  stills = null,
  bookmark = null,
  children,
}: {
  stills?: ReactNode;
  bookmark?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={[styles.row, { paddingEnd: bookmark ? spacing[3] : spacing[4] }]}>
      <View style={styles.body}>{children}</View>
      {stills}
      {bookmark}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  body: { flex: 1, minWidth: 0 },
  words: { flex: 1, minWidth: 0, gap: spacing[1] },
  name: { flexDirection: 'row', alignItems: 'center', columnGap: spacing[2], rowGap: spacing[1] },
  nameStacked: { flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  skipped: { opacity: SKIPPED_OPACITY },
  noBoard: { ...BOARD, borderRadius: borderRadius.sm },
});

/** For the press area inside a `ClimbRowFrame`. */
export const { climbRowBody } = StyleSheet.create({
  climbRowBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingStart: spacing[4],
    paddingEnd: ROW_BODY_END,
    paddingVertical: spacing[2],
  },
});
