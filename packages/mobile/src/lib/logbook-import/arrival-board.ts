import type { ArrivalClimb } from '@boardsesh/graphql/operations';
import { renderBoardToPlaylistConfig, type PlaylistBoardConfig } from '../playlists/board-details-for-playlist';

/**
 * The board to draw an imported climb on: the one the server resolved for the
 * climber, else the layout's default board. Null when neither resolves or the
 * climb has no holds, so the caller draws nothing rather than an empty wall.
 */
export function arrivalBoardConfig(boardType: string, climb: ArrivalClimb): PlaylistBoardConfig | null {
  if (!climb.frames) {
    return null;
  }
  return renderBoardToPlaylistConfig(boardType, climb.layoutId, climb.renderBoard);
}
