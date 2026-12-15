import type { BoardName } from '@boardsesh/board-constants';
import type { OgFamilyPhotoArt } from '../board-render';
import { selectProfileTickFacts } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import {
  summarizeProfileFacts,
  type ValidatedProfileSummaryInput,
} from '../../graphql/resolvers/ticks/profile-summary/summarize';
import { OG_PROFILE_GATE } from './documents';
import { createAnonymousOgContext, runOgDocument } from './run-document';
import { PostGateCache } from './post-gate-cache';
import { runCardRead } from './card-read-limit';
import { coalesceCardLoad } from './coalesce-card-load';
import { loadCardAvatar } from './load-avatar';
import { digestCard, digestDrawnData, type LoadedOgFamilyCard } from './card-model';
import {
  buildProfileRecapCardContent,
  recapCardDataOf,
  recapFactsWindow,
  recapSaysSoFar,
  type ProfileRecapCardData,
} from './profile-recap-model';
import { renderProfileRecapPanel } from './profile-recap-panel';

/** One recap card, after the route has validated and normalised every value. */
export type ProfileRecapCardRequest = {
  userId: string;
  /** `YYYY-MM`, inside `isRecapMonthOpen`. */
  month: string;
  /** The canonical IANA name (`canonicalTimeZone`), so one zone is one cache entry. */
  timeZone: string;
  boardType: BoardName | null;
  /**
   * The owner signed this link (`profile-recap-link.ts`). It opens their card
   * when the profile is private, and the month is read as the owner reads their
   * own recap. Unsigned, the card is what a stranger's `profileSummary` shows.
   */
  signedByOwner: boolean;
};

type RecapParts = { data: ProfileRecapCardData; panel: OgFamilyPhotoArt };

/**
 * A minute, as the hardest-send read on the profile card: long enough to absorb
 * one unfurl burst, short enough that a deleted tick leaves the card quickly.
 */
const RECAP_TTL_MS = 60_000;
/** Each entry holds a panel PNG of a few tens of kilobytes, so fewer than the family's 256. */
const RECAP_MAX_ENTRIES = 64;

const recapPartsCache = new PostGateCache<RecapParts | null>({ ttlMs: RECAP_TTL_MS, maxEntries: RECAP_MAX_ENTRIES });

/** Test seam: process-lifetime cache. */
export function resetProfileRecapCache(): void {
  recapPartsCache.clear();
}

/**
 * The month's numbers and calendar panel, or null when the month has no visible
 * send. The read is the `profileSummary` select bounded to the month's
 * `climbed_at` window, and the numbers are `buildProfileSummary`'s for that
 * month: the same rows the resolver would count, read cheaply.
 */
async function readRecapParts(request: ProfileRecapCardRequest, fontFamily: string): Promise<RecapParts | null> {
  const viewerUserId = request.signedByOwner ? request.userId : null;
  const rows = await selectProfileTickFacts(request.userId, viewerUserId, recapFactsWindow(request.month));
  const facts = rows.map((row) => row.fact);
  const scope: ValidatedProfileSummaryInput = {
    period: 'month',
    month: request.month,
    boardType: request.boardType,
    timeZone: request.timeZone,
  };
  const now = Date.now();
  const data = recapCardDataOf(summarizeProfileFacts(facts, scope, request.signedByOwner, now), facts, now);
  return data ? { data, panel: await renderProfileRecapPanel(data, fontFamily) } : null;
}

type RecapAccess = 'owner' | 'public';

/** The access level and the held-parts key. The access level is part of every key: an owner's read never answers a stranger. */
function recapKeyOf(request: ProfileRecapCardRequest): { access: RecapAccess; key: string } {
  const access: RecapAccess = request.signedByOwner ? 'owner' : 'public';
  return { access, key: [access, request.userId, request.month, request.timeZone, request.boardType ?? ''].join('|') };
}

/**
 * The profile gate, on every request and before any cache: a missing or
 * deleted account, or a private one without the owner's signature, is null.
 */
async function passRecapGate(
  request: ProfileRecapCardRequest,
): Promise<{ displayName: string | null; avatarUrl: string | null; isPrivate: boolean } | null> {
  const { publicProfile } = await runOgDocument<{
    publicProfile: { displayName: string | null; avatarUrl: string | null; isPrivate: boolean } | null;
  }>(OG_PROFILE_GATE, { userId: request.userId }, createAnonymousOgContext());
  if (!publicProfile || (publicProfile.isPrivate && !request.signedByOwner)) {
    return null;
  }
  return publicProfile;
}

/**
 * The month's held numbers and panel. The panel is drawn inside the read slot
 * too, so a caller cycling months or zones queues behind one slot and is shed
 * with a 503, never fanned out.
 */
function readHeldRecapParts(request: ProfileRecapCardRequest, key: string, fontFamily: string) {
  return recapPartsCache.read(key, () => runCardRead(() => readRecapParts(request, fontFamily)));
}

/**
 * What www's recap share page prints beside the card (`/profile/{id}/recap/{month}`):
 * the climber's name and the card's own headline numbers.
 */
export type ProfileRecapSummary = {
  /** Trimmed, or null when the climber has none; the page supplies its own fallback. */
  displayName: string | null;
  month: string;
  sends: number;
  climbingDays: number;
  /** The card's second line ends `so far` (`recapHeroLines`). */
  soFar: boolean;
  /**
   * Whether the climber's profile page is public, so the share page may link
   * to it. False only on an owner-signed link to a private profile, whose
   * holder could read the same from the profile URL itself.
   */
  profilePublic: boolean;
};

/**
 * The share page's words for one card, or `null` for the family 404. The same
 * gate as the card on every request, then the same held parts under the same
 * key, so the page and the image it advertises always agree, and the image an
 * unfurler fetches next finds the month already read and drawn.
 */
export async function loadProfileRecapSummary(
  request: ProfileRecapCardRequest,
  fontFamily: string,
): Promise<ProfileRecapSummary | null> {
  const profile = await passRecapGate(request);
  if (!profile) {
    return null;
  }
  const parts = await readHeldRecapParts(request, recapKeyOf(request).key, fontFamily);
  if (!parts) {
    return null;
  }
  const { data } = parts;
  return {
    displayName: profile.displayName?.trim() || null,
    month: data.month,
    sends: data.sends,
    climbingDays: data.climbingDays,
    soFar: recapSaysSoFar(data),
    profilePublic: !profile.isPrivate,
  };
}

/**
 * Load a recap card, or `null` for the 404. The profile gate runs on every
 * request, before any cache: a missing or deleted account, or a private one
 * without the owner's signature, stops there. A month with no visible send is
 * the same 404.
 */
export function loadProfileRecapCard(
  request: ProfileRecapCardRequest,
  fontFamily: string,
): Promise<LoadedOgFamilyCard | null> {
  const { access, key } = recapKeyOf(request);
  return coalesceCardLoad(`profile-recap:${key}`, async () => {
    const publicProfile = await passRecapGate(request);
    if (!publicProfile) {
      return null;
    }

    const parts = await readHeldRecapParts(request, key, fontFamily);
    if (!parts) {
      return null;
    }

    const avatar = await loadCardAvatar(publicProfile.avatarUrl);
    const content = buildProfileRecapCardContent({
      displayName: publicProfile.displayName,
      avatar,
      data: parts.data,
      fontFamily,
    });
    return {
      // The access level is in the byte key as well. An owner's render and a
      // stranger's draw the same picture whenever the owner hides nothing that
      // month, and a shared entry would answer the stranger with
      // `Server-Timing: cache;desc=hit`, saying so.
      digest: digestDrawnData({ access, card: digestCard(null, content), panel: parts.panel.digest }),
      art: null,
      photo: parts.panel,
      content,
    };
  });
}
