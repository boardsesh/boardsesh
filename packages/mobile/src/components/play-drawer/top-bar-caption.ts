import { resolvePreviewNoteOnLine } from './then-signposts';

type TopBarCaptionInputs = {
  busyWallCaption: string | null;
  /** The board let go mid-drive. */
  letsGoCaption: string | null;
  crewPutUpCaption: string | null;
  /** "Spraywall climb · you're on Kilter" (#8510). */
  otherBoardCaption: string | null;
  /** "No signal" (#9009). */
  outageCaption: string | null;
  /** "Preview · Up next: 4 waiting", in place of "not on the wall". */
  previewNote: string | null;
  browseCaption: string | null;
  /** On the climber's own climb: "Up next first · 4 climbs". */
  upNextFirstCaption: string | null;
};

export type TopBarCaption = {
  topBarCaption: string | null;
  previewNoteOnLine: string | null;
  /**
   * What became of a Climb later tap gives way: the wall changed just now, or
   * there is an outage. It takes the line from the standing notes for a few
   * seconds, "you're on Kilter" too: Switch to {board} has the bookmark beside it,
   * and that note never goes. Not one of the inputs, so a save does not render
   * the player.
   */
  outranksClimbLater: boolean;
};

/**
 * Line 2 of the player's top bar holds one caption, first match wins in the
 * order of the inputs. An outage gives way to what the wall is doing right now
 * and outranks the standing notes, which the wall button says too.
 *
 * `previewNoteOnLine` is the preview note only when it is the one showing: only
 * then does it spend its caps, and only then is it read as the board's value.
 */
export function resolveTopBarCaption({
  busyWallCaption,
  letsGoCaption,
  crewPutUpCaption,
  otherBoardCaption,
  outageCaption,
  previewNote,
  browseCaption,
  upNextFirstCaption,
}: TopBarCaptionInputs): TopBarCaption {
  const wallNews = busyWallCaption ?? letsGoCaption ?? crewPutUpCaption;
  return {
    topBarCaption: wallNews ?? otherBoardCaption ?? outageCaption ?? previewNote ?? browseCaption ?? upNextFirstCaption,
    outranksClimbLater: (wallNews ?? outageCaption) !== null,
    previewNoteOnLine: resolvePreviewNoteOnLine({
      previewNote,
      busyWallUp: busyWallCaption !== null,
      letsGoCaption,
      crewPutUpCaption,
      otherBoardCaption,
      outageCaption,
    }),
  };
}
