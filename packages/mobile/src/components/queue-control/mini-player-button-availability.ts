import type { MiniPlayerButtonId } from '../../lib/mini-player-buttons';

export type MiniPlayerAvailability = {
  /**
   * The climb on the wall is in a timed workout block (#6231): its stage moves
   * the wall on its own beat, so ⏮ ⏭ would skip a rep. True even where the bar
   * can't offer Fell / Sent (signed out, a draft, another board's climb).
   */
  inTimedBlock: boolean;
  /** The climb's board mirrors (Tension, Decoy, Woods...): `boardSupportsMirroring`. */
  mirror: boolean;
  signedIn: boolean;
  /** The climber has a Climb later list to save to (`useIsClimbLaterOffered`): signed in, on a server that knows it. */
  climbLaterOffered: boolean;
  isDraft: boolean;
  angleAdjustable: boolean;
  /** The `/play` route is up: the host's angle sheet would present behind it, so the bar has no Angle (the player has its own). */
  playerRouteUp: boolean;
  /**
   * An iPad or an Android tablet (`useDeviceLayout().isTablet`, launch-fixed):
   * the only devices that offer Wall display, as `WallDisplayEntry` does. The
   * open Duo is a phone, so it has none.
   */
  tablet: boolean;
};

/**
 * Whether a button can take a place on the bar right now. No ⏮ ⏭ in a timed
 * workout block; Mirror only on a board that mirrors; Favorite and Queue need an
 * account, and Climb later its list as well; a draft has no link to share; a
 * fixed-angle board has no angle to change, and neither does the bar while the
 * player route is up. Wall display is for a tablet mounted at the board, and
 * is not offered over the player either (the player covers the tabs it opens over).
 */
export function isMiniPlayerButtonAvailable(
  buttonId: MiniPlayerButtonId,
  {
    inTimedBlock,
    mirror,
    signedIn,
    climbLaterOffered,
    isDraft,
    angleAdjustable,
    playerRouteUp,
    tablet,
  }: MiniPlayerAvailability,
): boolean {
  switch (buttonId) {
    case 'previous':
    case 'next':
      return !inTimedBlock;
    case 'mirror':
      return mirror;
    case 'favorite':
    case 'queue':
      return signedIn;
    case 'climbLater':
      return climbLaterOffered;
    case 'share':
      return !isDraft;
    case 'angle':
      return angleAdjustable && !playerRouteUp;
    case 'wallDisplay':
      return tablet && !playerRouteUp;
  }
}
