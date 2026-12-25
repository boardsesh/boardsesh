import type { ComparedVideo } from '../../lib/video-compare/comparison';

// Expo owns a player for one source. The deck, Line up and its stills all use seconds since the trim
// started. Translate only at the native boundary, including on phones that play one climber at a time.
const trims = new WeakMap<object, { start: number; seconds: number }>();

export function applyPlayerTrim(player: object, clip?: ComparedVideo) {
  if (clip?.attempt) {
    trims.set(player, { start: clip.attempt.startMs / 1000, seconds: clip.seconds });
  }
}

export const fileTime = (player: object, elapsed: number) => elapsed + (trims.get(player)?.start ?? 0);

export const clipTime = (player: object, absolute: number) => absolute - (trims.get(player)?.start ?? 0);

export function clipSeconds(player: { duration: number }): number {
  const trim = trims.get(player);
  return trim ? Math.min(trim.seconds, player.duration - trim.start) : player.duration;
}
