import { createHmac } from 'node:crypto';
import type { HostedBetaRow } from '@boardsesh/db/schema';
import { workerConfig } from './worker';

const ONE_HOUR = 60 * 60 * 1000;

function signingConfig() {
  const key = process.env.HOSTED_BETA_PLAYBACK_KEY?.trim();
  const worker = workerConfig();
  return worker && key && key.length >= 32 ? { origin: worker.origin, key } : null;
}

/** False means that nobody can watch, not that anybody can. */
export const canSignPlayback = () => signingConfig() !== null;

/**
 * Links to the files of one video. Whoever has one can watch, so only pass a row
 * that climbVideoWatchableCondition let through, and never log them.
 *
 * Signed here, because a list of twenty videos would otherwise be twenty calls to
 * the Worker. They end on a whole hour, at least one hour from now: within the
 * hour everybody gets the same link, and phones can keep the covers.
 */
export function signPlayback(
  video: Pick<HostedBetaRow, 'id' | 'generation' | 'width' | 'height' | 'hiddenAt'>,
  now = Date.now(),
) {
  const { id, generation, width, height, hiddenAt } = video;
  const signing = signingConfig();
  if (!signing || !generation || !width || !height) {
    throw new Error('Nothing to sign: no playback key, or no files yet');
  }
  const expires = Math.ceil(now / ONE_HOUR + 1) * ONE_HOUR;
  // The Worker refuses `play` links to a video that is taken down. Its owner can
  // still look at it.
  const directory = [hiddenAt ? 'review' : 'play', id, generation, expires].join('/');
  const signature = createHmac('sha256', signing.key)
    .update('beta-v1/' + directory)
    .digest('hex');
  const base = [signing.origin, directory, signature].join('/');
  return {
    hlsUrl: base + '/master.m3u8',
    // The encoder makes the larger one only for a source that is that big.
    mp4Url: base + (Math.min(width, height) > 720 ? '/video-1080.mp4' : '/video-720.mp4'),
    posterUrl: base + '/poster.jpg',
    smallPosterUrl: base + '/poster-small.jpg',
    expiresAt: new Date(expires).toISOString(),
  };
}
