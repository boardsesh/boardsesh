import { router } from 'expo-router';
import type { Climb } from '@boardsesh/shared-schema';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { BoardConfig } from '../../providers/drawer-host-provider';

/** A video and what the page it was opened from knows about it. */
export type VideoToWatch = {
  video: ShownVideo;
  /** Only from a climb. A profile knows the climb's name and no more. */
  climb?: Climb;
  board?: BoardConfig;
  /** Takes them to the climber's profile, past whatever is under the player. Left out on that profile itself. */
  onOpenClimberProfile?: (userId: string) => void;
};

// In memory, because a route's address is written to logs and to analytics, and has no room for this.
const videos = new Map<string, VideoToWatch>();

/** Opens the player on one video posted here. */
export function openVideo(toWatch: VideoToWatch): void {
  const { id } = toWatch.video;
  videos.set(id, toWatch);
  router.push({ pathname: '/video', params: { id } });
}

export const videoToWatch = (id: string | undefined): VideoToWatch | null =>
  (id === undefined ? undefined : videos.get(id)) ?? null;

export const dropVideoToWatch = (id: string): void => {
  videos.delete(id);
};
