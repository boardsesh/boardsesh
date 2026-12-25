// Another climber's rung and points (#8409, profile-integration.md section 3)
// as plain data: the follower line's "Rung 6", the Points shelf's row and the
// compare sheet's two rows. The standing is
// `PublicUserProfile.contributionStanding`: rung and lifetime points
// only. Their history, split and "to next rung" stay private, so none of them
// is in this shape. The server sends null when a visitor may not see it
// (private account, flag off, blocked, below the first rung); a rung under 1
// is treated the same, so nothing reads "Rung 0".

import { FIRST_RUNG_AT } from '@boardsesh/contribution-points';
import { formatCount, pointsTotal, type Translate } from '../../contributions/contribution-row-model';

/** `PublicUserProfile.contributionStanding`: null when the visitor may not see it. */
export type PublicContributionStanding = { rung: number; lifetimePoints: number };

/**
 * The viewer's own standing, for the compare sheet's "You" row: the shape of
 * their `ContributionStanding`, so it passes straight in. No rung below the first floor.
 */
export type ViewerContributionStanding = { rung?: number | null; lifetimePoints: number };

/** The rung to show, or null when there is nothing a visitor may see. */
export function publicRungOf(standing: PublicContributionStanding | null | undefined): number | null {
  if (!standing || !Number.isInteger(standing.rung) || standing.rung < 1) {
    return null;
  }
  return standing.rung;
}

/**
 * The rung another climber's follower line ends with ("· Rung 6"), or null for
 * no run. Your own follower line never carries it (decision D1): the Points
 * shelf already says it on your own Profile.
 */
export function followerLineRung(
  standing: PublicContributionStanding | null | undefined,
  perspective: 'self' | 'other',
): number | null {
  return perspective === 'other' ? publicRungOf(standing) : null;
}

export type PublicPointsShelfModel = {
  /** "Rung 6" */
  title: string;
  /** "1,240 points" */
  points: string;
  /** "Rung 6, 1,240 points. Shows how you compare." */
  accessibilityLabel: string;
};

/**
 * The shelf's one row, or null when it draws nothing. Lifetime points only
 * (decision D2): followers-only ticks earn points too, so a monthly figure
 * could show activity the visible sends hide.
 */
export function buildPublicPointsShelfModel(
  standing: PublicContributionStanding | null | undefined,
  t: Translate,
  locale: string,
): PublicPointsShelfModel | null {
  const rung = publicRungOf(standing);
  if (rung === null || !standing) {
    return null;
  }
  const { lifetimePoints } = standing;
  return {
    title: t('standing.rung', { rung }),
    points: pointsTotal(lifetimePoints, t, locale),
    accessibilityLabel: t('public.rowA11y', {
      count: lifetimePoints,
      rung,
      points: formatCount(lifetimePoints, locale),
    }),
  };
}

export type CompareRowModel = {
  key: 'owner' | 'viewer';
  /** "Priya", or "You". */
  name: string;
  /** For the avatar's initials. */
  avatarName: string;
  avatarUri: string | null;
  /** "Rung 6", or "First rung at 25 points" for a viewer below it. */
  rung: string;
  /** "1,240" */
  points: string;
  accessibilityLabel: string;
};

export type CompareSheetModel = {
  /** "Rung 6" */
  title: string;
  /** "Priya has 1,240 points from every board." */
  summary: string;
  rows: readonly CompareRowModel[];
};

export type CompareOwner = { name: string; avatarName?: string; avatarUri?: string | null };

/**
 * The sheet's owner from their display name: the copy uses the first word
 * ("Priya Raman" reads "Priya"), the avatar's initials the whole name. A name
 * with no space (a handle, or a name written without spaces) stays whole.
 */
export function compareOwnerOf(displayName: string, avatarUri: string | null): CompareOwner {
  const wholeName = displayName.trim();
  const firstWord = wholeName.split(/\s+/)[0];
  return { name: firstWord || wholeName, avatarName: wholeName, avatarUri };
}
export type CompareViewer = { name: string; avatarUri?: string | null; standing: ViewerContributionStanding };

function viewerRow(viewer: CompareViewer, t: Translate, locale: string): CompareRowModel {
  const { rung, lifetimePoints } = viewer.standing;
  const points = formatCount(lifetimePoints, locale);
  const base = {
    key: 'viewer' as const,
    name: t('public.you'),
    avatarName: viewer.name,
    avatarUri: viewer.avatarUri ?? null,
  };
  if (rung != null && rung >= 1) {
    return {
      ...base,
      rung: t('standing.rung', { rung }),
      points,
      accessibilityLabel: t('public.youA11y', { count: lifetimePoints, rung, points }),
    };
  }
  const first = formatCount(FIRST_RUNG_AT, locale);
  return {
    ...base,
    key: 'viewer',
    rung: t('standing.firstRung', { points: first }),
    points,
    accessibilityLabel: t('public.youFirstRungA11y', { count: lifetimePoints, points, first }),
  };
}

/**
 * The sheet's heading and two rows: the profile's owner, then you. A viewer
 * with no standing (signed out, or their flag is off) gets no "You" row.
 */
export function buildCompareSheetModel(
  owner: CompareOwner,
  ownerStanding: PublicContributionStanding,
  viewer: CompareViewer | null,
  t: Translate,
  locale: string,
): CompareSheetModel {
  const { rung, lifetimePoints } = ownerStanding;
  const points = formatCount(lifetimePoints, locale);
  const ownerRow: CompareRowModel = {
    key: 'owner',
    name: owner.name,
    avatarName: owner.avatarName ?? owner.name,
    avatarUri: owner.avatarUri ?? null,
    rung: t('standing.rung', { rung }),
    points,
    accessibilityLabel: t('public.ownerA11y', { count: lifetimePoints, name: owner.name, rung, points }),
  };
  return {
    title: t('standing.rung', { rung }),
    summary: t('public.summary', { count: lifetimePoints, name: owner.name, points }),
    rows: viewer ? [ownerRow, viewerRow(viewer, t, locale)] : [ownerRow],
  };
}
