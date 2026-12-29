import type { Homography } from '@boardsesh/spray-wall-geometry';
import { initialPlane, pooledPlane, spansBoard } from './board-fit';
import { bytes } from './convolution';
import type { PixelImage } from './features';
import { chooseHomewallFit, confirmsHomewallBolts } from './homewall';
import { rectifiedView } from './rectified-view';
import { refinePlane } from './refine-plane';
import { boardCrop } from './registration-crop';
import type { Prediction } from './registration-net';

// These layouts had too few convincing views or too many disagreements
// with the reference grid on the tuning set. Still offer the fitted grid.
const REVIEW_ONLY = new Set(['decoy-2', 'moonboard-6', 'tension-11']);
const MAX_PREDICTIONS = 5;
type View = 'original' | 'closer' | 'partial' | 'wider' | 'rectified' | 'pooled';
type RoughPlane = NonNullable<ReturnType<typeof initialPlane>>;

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
  const {
    registrationProfile,
    prepareBoard,
    predictBoard,
    predictPartialBoard,
    predictRectifiedBoard,
    lightPanelWeights,
    SIDE,
  } = await import('./registration-net');
  const profile = registrationProfile(scope);
  if (!profile) {
    return undefined;
  }
  const weights = installedRegions(profile.coefficients, installed);
  const rough: RoughPlane[] = [];
  const views: Prediction[][] = [];
  let predictions = 0;
  async function fit(votes: Prediction[], source: View) {
    predictions++;
    if (source !== 'rectified' && source !== 'pooled') {
      views.push(votes);
    }
    const coarse = initialPlane(votes);
    if (!coarse) {
      return null;
    }
    rough.push(coarse);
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
    const minimumMargin = source === 'closer' ? 0.08 : 0.04;
    if (source === 'rectified' && (fine.evidence < 4 || agreement < 0.7 || fine.margin < 0.02)) {
      return null;
    }
    if (
      source !== 'original' &&
      source !== 'rectified' &&
      (fine.evidence < 5 || agreement < 0.75 || fine.margin < minimumMargin)
    ) {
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

  // Reuse only within this frame. No model retains the climber's pixels.
  const prepared = await prepareBoard(image, pause);
  const votes = await predictBoard(prepared, profile.index, pause);
  const original = await fit(votes, 'original');
  const firstMatch = original?.match ?? null;
  const tryPartial = !original || original.agreement < 0.7;
  if (original && (original.match.confident || (!tryPartial && original.match.score >= 0.1))) {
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
  if (tryPartial) {
    const partial = await fit(await predictPartialBoard(prepared, profile.index, pause), 'partial');
    if (
      partial &&
      (!original || (partial.margin > original.margin && partial.match.score > original.match.score * 1.15))
    ) {
      return partial.match;
    }
  }
  if (firstMatch && firstMatch.score >= 0.1) {
    return firstMatch;
  }

  // The local contrast test can reject a plane that still describes
  // the tilt well enough to read the hold pattern from straight ahead.
  // If none of the rough planes is well supported, first try more space
  // around the board.
  if (!original && !rough.some(({ support }) => support >= 0.135)) {
    const wider = await boardCrop(image, votes, SIDE, pause, 'wider');
    if (wider) {
      const retry = await predictBoard(await prepareBoard(wider.image, pause), profile.index, pause);
      const recovered = await fit(wider.originalPositions(retry), 'wider');
      if (recovered) {
        return recovered.match;
      }
    }
  }
  const correct = async (plane: Homography, source: 'rectified' | 'pooled') => {
    const view = await rectifiedView(image, plane, SIDE, pause);
    const corrected = await predictRectifiedBoard(await prepareBoard(view.image, pause), profile.index, pause);
    return fit(view.originalPositions(corrected), source);
  };
  const strongest = rough.sort((a, b) => b.support - a.support)[0];
  if (strongest) {
    const result = await correct(strongest.fit, 'rectified');
    if (
      result &&
      (!original || (result.margin > original.margin && result.match.score > original.match.score * 1.35))
    ) {
      return result.match;
    }
  }
  // No placement survived. A close-up and a wider view can recognise
  // different rows. Give their combined estimate the stricter partial
  // view checks, and stay within the same per-frame prediction limit.
  if (firstMatch) {
    return firstMatch;
  }
  if (predictions < MAX_PREDICTIONS) {
    const pooled = await pooledPlane(views, pause);
    if (pooled) {
      const recovered = await correct(pooled, 'pooled');
      if (recovered) {
        return recovered.match;
      }
    }
  }
  return recoverContrast(image, scope, pause, installed, rough);
}

/** The same hold shape can be light on dark plywood or dark on a light
 * panel. Only reconsider rejected planes. Never skip review on a retry. */
export async function recoverContrast(
  image: PixelImage,
  scope: string,
  pause: () => Promise<void> | null,
  installed: readonly [number, number][],
  rough: readonly RoughPlane[],
) {
  if (!rough.length) {
    return null;
  }
  const { contrastPatterns } = await import('./contrast-model');
  const patterns = contrastPatterns[scope] ?? [];
  // Include the final rectified predictions when choosing the two best
  // starting points. No new network pass or video frame is needed.
  const [first, second] = [...rough].sort((a, b) => b.support - a.support);
  const [low, middle] = patterns.map((pattern) => installedRegions(new Int8Array(bytes(pattern).buffer), installed));
  for (const [plane, weights] of [
    [first, low],
    [first, middle],
    [second, low],
  ] as const) {
    if (!plane || !weights) {
      continue;
    }
    const pending = pause();
    if (pending) {
      await pending;
    }
    const fine = await refinePlane(image, plane.fit, weights, pause, scope);
    const agreement = fine.support / fine.total;
    if (fine.spread && fine.evidence >= 4 && agreement >= 0.7 && fine.margin >= 0.04) {
      return { fit: fine.fit, confident: false, score: Math.min(1, fine.evidence / 60) * agreement };
    }
  }
  return null;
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
