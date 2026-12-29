import { initialPlane } from './board-fit';
import type { PixelImage } from './features';
import { chooseHomewallFit, confirmsHomewallBolts } from './homewall';
import { refinePlane } from './refine-plane';

// These layouts had too few convincing views or too many disagreements
// with the reference grid on the tuning set. Still offer the fitted grid.
const REVIEW_ONLY = new Set(['decoy-2', 'moonboard-6', 'tension-11']);

export function canSkipReview(scope: string, support: number, evidence: number, agreement: number, margin: number) {
  // Repeated rows on the full 2024 MoonBoard need a more distinct peak.
  const minimumMargin = scope === 'moonboard-3' ? 0.16 : 0.12;
  return !REVIEW_ONLY.has(scope) && support >= 0.23 && evidence >= 12 && agreement >= 0.9 && margin >= minimumMargin;
}

/**
 * Project the layout's reference square onto a video frame. Both output
 * axes are in units of the longer side. An unknown layout (undefined) can
 * use the panel edges. A failed match (null) needs manual alignment.
 */
export async function locateBoard(
  image: PixelImage,
  scope: string,
  pause: () => Promise<void> | null,
  installed: readonly [number, number][],
) {
  const { registrationProfile, predictBoard, lightPanelWeights } = await import('./registration-net');
  const profile = registrationProfile(scope);
  if (!profile) {
    return undefined;
  }
  const weights = installedRegions(profile.coefficients, installed);
  const votes = await predictBoard(image, profile.index, pause);
  const coarse = initialPlane(votes);
  if (!coarse) {
    return null;
  }
  const standard = await refinePlane(image, coarse.fit, weights, pause, scope);
  // Reuse the same network prediction and restart there, before the
  // standard filter could pull the grid into the gaps between holds.
  const retry = scope === 'kilter-8' && (!standard.spread || standard.evidence < 3 || standard.margin < 0.12);
  const fine = retry
    ? chooseHomewallFit(
        standard,
        await refinePlane(image, coarse.fit, installedRegions(lightPanelWeights(), installed), pause, scope),
      )
    : standard;
  if (!fine || !fine.spread || fine.evidence < 3) {
    return null;
  }
  const agreement = fine.support / fine.total;
  const confident =
    canSkipReview(scope, coarse.support, fine.evidence, agreement, fine.margin) &&
    (fine === standard || confirmsHomewallBolts(image, fine.fit, installed));
  const score = Math.min(1, fine.evidence / 60) * agreement;
  return { fit: fine.fit, confident, score };
}

/** Only patches containing installed holds may vote. Keep their surrounding
 * contrast for measuring movement within the patch. */
function installedRegions(weights: Int8Array, installed: readonly [number, number][]) {
  const covered = new Uint8Array(81);
  for (const [u, v] of installed) {
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      continue;
    }
    covered[Math.floor(v * 9) * 9 + Math.floor(u * 9)] = 1;
  }
  for (let patch = 0; patch < covered.length; patch++) {
    if (covered[patch]) {
      continue;
    }
    const start = Math.floor(patch / 9) * 8 * 72 + (patch % 9) * 8;
    for (let i = start; i < start + 8 * 72; i += 72) {
      weights.fill(0, i, i + 8);
    }
  }
  return weights;
}
