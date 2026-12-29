import { initialPlane, spansBoard } from './board-fit';
import type { PixelImage } from './features';
import { chooseHomewallFit, confirmsHomewallBolts } from './homewall';
import { refinePlane } from './refine-plane';
import { boardCrop } from './registration-crop';
import type { Prediction } from './registration-net';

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
  const { registrationProfile, prepareBoard, predictBoard, predictPartialBoard, lightPanelWeights, SIDE } =
    await import('./registration-net');
  const profile = registrationProfile(scope);
  if (!profile) {
    return undefined;
  }
  const weights = installedRegions(profile.coefficients, installed);
  async function fit(votes: Prediction[], source: 'original' | 'closer' | 'partial') {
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
    // Every recovery needs a human check. A partial wall has fewer
    // positions to distinguish it from the same grid one column over.
    const minimumMargin = source === 'partial' ? 0.04 : 0.08;
    if (source !== 'original' && (fine.evidence < 5 || agreement < 0.75 || fine.margin < minimumMargin)) {
      return null;
    }
    const confident =
      source === 'original' &&
      !('corrected' in fine) &&
      canSkipReview(scope, coarse.support, fine.evidence, agreement, fine.margin) &&
      (fine === standard || confirmsHomewallBolts(image, fine.fit, installed));
    const score = Math.min(1, fine.evidence / 60) * agreement;
    return { match: { fit: fine.fit, confident, score }, margin: fine.margin, agreement };
  }

  // Reuse only within this frame. Neither model retains the climber's pixels.
  const prepared = await prepareBoard(image, pause);
  const votes = await predictBoard(prepared, profile.index, pause);
  const original = await fit(votes, 'original');
  const firstMatch = original?.match ?? null;
  if (original && (original.agreement >= 0.7 || original.match.confident)) {
    return firstMatch;
  }
  if (!spansBoard(installed.filter(onPanel).map(([u, v]) => ({ u, v })))) {
    return firstMatch;
  }
  if (!original) {
    const crop = await boardCrop(image, votes, SIDE, pause);
    if (crop) {
      const closer = await predictBoard(await prepareBoard(crop.image, pause), profile.index, pause);
      const recovered = await fit(crop.originalPositions(closer), 'closer');
      if (recovered) {
        return recovered.match;
      }
    }
  }
  // A clipped board still covers many of the network's 24 × 24 cells.
  // Keep small, empty or textureless views out of this extra pass.
  if (votes.length < 24) {
    return firstMatch;
  }
  const partial = await fit(await predictPartialBoard(prepared, profile.index, pause), 'partial');
  if (
    !partial ||
    (original && (partial.margin <= original.margin || partial.match.score <= original.match.score * 1.15))
  ) {
    return firstMatch;
  }
  return partial.match;
}

function onPanel([u, v]: [number, number]) {
  return u >= 0 && u < 1 && v >= 0 && v < 1;
}

/** Only patches containing installed holds may vote. Keep their surrounding
 * contrast for measuring movement within the patch. */
function installedRegions(weights: Int8Array, installed: readonly [number, number][]) {
  const covered = new Uint8Array(81);
  for (const position of installed) {
    if (!onPanel(position)) {
      continue;
    }
    const [u, v] = position;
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
