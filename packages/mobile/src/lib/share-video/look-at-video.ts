import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import { usableVideo, type PickedVideo } from '../video-compare/new-comparison';
import { openForStill } from '../climb-videos/video-still';
import { filmedAt } from './filmed-at';

const LONGEST_SIDE = 480;

export type LookedAt = {
  video: PickedVideo;
  /** The first frame. */
  still: VideoThumbnail;
  /** When it was filmed, or null when the file does not say. */
  filmedMs: number | null;
};

/** `empty`: it opens, and there is nothing in it. */
export type LookProblem = 'unreadable' | 'empty';

async function firstFrame(player: VideoPlayer, seconds: number): Promise<VideoThumbnail> {
  const frameAt = async (moment: number) => {
    const [still] = await player.generateThumbnailsAsync([moment], { maxWidth: LONGEST_SIDE, maxHeight: LONGEST_SIDE });
    return still;
  };
  // After a trim there can be nothing yet at 0.
  return frameAt(0).catch(() => frameAt(Math.min(0.5, seconds / 2)));
}

/** Everything "Which climb?" has to know about a video, read from its file. */
export async function lookAtVideo(uri: string, arrivedMs: number): Promise<LookedAt | LookProblem> {
  try {
    const [filmedMs, opened] = await Promise.all([
      filmedAt(uri, arrivedMs),
      openForStill(uri, async (player) => {
        const seconds = player.duration;
        if (!(seconds > 0)) {
          return 'empty';
        }
        const still = await firstFrame(player, seconds);
        const size = (player.videoTrack ?? player.availableVideoTracks[0])?.size ?? still;
        // The size of a track is how it was stored. A phone held upright stores it on its side.
        const isOnItsSide = size.width > size.height !== still.width > still.height;
        const [width, height] = isOnItsSide ? [size.height, size.width] : [size.width, size.height];
        const video = usableVideo({ uri, width, height, duration: seconds * 1000 });
        return video && { video, still };
      }),
    ]);
    if (opened === 'empty') {
      return 'empty';
    }
    return opened ? { ...opened, filmedMs } : 'unreadable';
  } catch {
    // The player's message can name the file, so it is not reported.
    return 'unreadable';
  }
}
