// A dev client or an older installed runtime may lack the whole picker,
// or have the picker but no text reader. Neither should block the grid.
export function titleReader() {
  try {
    const intake = require('../../../modules/video-intake/src') as typeof import('../../../modules/video-intake/src');
    return intake.readFrameWords;
  } catch {
    return undefined;
  }
}
