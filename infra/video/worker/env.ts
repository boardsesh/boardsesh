import type { VideoJob } from './job';

export interface Env {
  WORKER_ORIGIN: string;
  HOSTED_BETA_SERVICE_TOKEN: string;
  /** Signs links to finished videos, and nothing else. The backend has it too. */
  HOSTED_BETA_PLAYBACK_KEY: string;
  SOURCES: R2Bucket;
  PLAYBACK: R2Bucket;
  VIDEOS: DurableObjectNamespace<VideoJob>;
  ENCODE: Queue<string>;
}

/** A shorter one can be guessed, and a missing one would let anybody sign. */
export const isStrong = (secret: string | undefined) => (secret?.length ?? 0) >= 32;
export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 250 * 1024 * 1024;
// 60 s at 1080 and 60 pictures a second is about 69 MiB at most. The encoder has the same limit.
export const MAX_OUTPUT_SIZE = 96 * 1024 * 1024;
export const DAY = 86_400_000;
export const PART_LINK_MS = DAY;
// The backend ends an unfinished upload after a day and says so. This is the
// backstop for when it cannot, so it has to come later.
export const UPLOAD_MS = DAY + 3_600_000;
export const ATTEMPT_MS = 10 * 60_000;
export const VIDEO_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
export const OUTPUT_FILE = /^[a-zA-Z0-9_-]{1,64}\.(ts|m3u8|jpg|mp4)$/;
export const sourceKey = (id: string) => 'uploads/' + id;
