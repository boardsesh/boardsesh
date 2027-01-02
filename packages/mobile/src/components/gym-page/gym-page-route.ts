// Where the gym screens live, for every surface that opens them: the gym page,
// the gym map, the gym editor and the gym's insights.
//
// Each is registered twice: on the root stack (`app/gyms/...`: Home's gym map,
// Gyms you run, notifications), and as a one-line re-export in the board
// picker's own modal stack (`app/boards/gym/[gym].tsx`, `app/boards/gyms.tsx`,
// `app/boards/gyms/edit.tsx`, `app/boards/gyms/analytics.tsx`), so a push from
// inside the picker lands on top of it with a back chevron. Pushing a root copy
// from inside the picker goes wrong two ways (docs/mobile/mobile-sheets-vs-routes.md):
// it lands in a different navigator from the one the climber is looking at, and
// expo-router presents a root route with no `presentation` as a modal whenever
// a modal sits under it, so on iOS it stacks a second sheet on the picker.
//
// The full-screen gym map (`app/gym-map/`, #8961) is a third stack: a root
// transparentModal with its own copies, so the gym page pushes inside it.

import type { GymPageQrMedium } from '@boardsesh/analytics';

/** Which stack the opener is standing in. */
export type GymPageStack = 'root' | 'boards' | 'gym-map';

function inStack<Root extends string, Boards extends string, GymMap extends string>(
  stack: GymPageStack,
  paths: { root: Root; boards: Boards; gymMap: GymMap },
): Root | Boards | GymMap {
  if (stack === 'boards') {
    return paths.boards;
  }
  return stack === 'gym-map' ? paths.gymMap : paths.root;
}

/** The gym route accepts a UUID from the app or a slug from a pasted link. */
export function isGymUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** `?claim=denied`: opened from a "we couldn't confirm you run it" notice. */
export const GYM_PAGE_CLAIM_DENIED = 'denied';

export type GymPageHref = {
  pathname: '/gyms/[gym]' | '/boards/gym/[gym]' | '/gym-map/gym/[gym]';
  params: {
    gym: string;
    returnTo?: string;
    claim?: typeof GYM_PAGE_CLAIM_DENIED;
    /** A printed code that opened `/gym/{slug}`; the page counts it (never `src`/`medium`). */
    scannedFrom?: GymPageQrMedium;
  };
};

/**
 * The gym page for a gym uuid. `returnTo` is the tab a board picked on the page
 * returns to; the board picker forwards its own so a pick lands where the picker
 * was opened from. Absent, the page returns to Climbs. `claimDenied` opens the
 * page on the claimant's denial card, with a way to try again. `qrMedium` is a
 * printed gym code's `?src=qr&medium=…` that opened `/gym/{slug}` in the app;
 * it travels as `scannedFrom` and the page counts it once the gym loads
 * (`use-gym-qr-scan.ts`). A plain `src`/`medium` on the page's own URL is www's
 * "Open in Boardsesh" hand-off, which www already counted.
 */
export function gymPageHref(
  gymUuid: string,
  stack: GymPageStack = 'root',
  returnTo?: string,
  options: { claimDenied?: boolean; qrMedium?: GymPageQrMedium | null } = {},
): GymPageHref {
  return {
    pathname: inStack(stack, { root: '/gyms/[gym]', boards: '/boards/gym/[gym]', gymMap: '/gym-map/gym/[gym]' }),
    params: {
      gym: gymUuid,
      ...(returnTo ? { returnTo } : {}),
      ...(options.claimDenied ? { claim: GYM_PAGE_CLAIM_DENIED } : {}),
      ...(options.qrMedium ? { scannedFrom: options.qrMedium } : {}),
    },
  };
}

export type GymMapHref = {
  pathname: '/gyms' | '/boards/gyms' | '/gym-map';
  params: Record<string, string>;
};

/**
 * The gym map. Inside the picker it is the picker's own copy, a map card over
 * the list (no second draggable panel inside the sheet); on the root stack the
 * full-screen map with its panel.
 */
export function gymMapHref(stack: GymPageStack, params: Record<string, string> = {}): GymMapHref {
  return { pathname: inStack(stack, { root: '/gyms', boards: '/boards/gyms', gymMap: '/gym-map' }), params };
}

export type GymEditHref = {
  pathname: '/gyms/edit' | '/boards/gyms/edit' | '/gym-map/edit';
  params: { gymUuid: string };
};

/** The gym editor (details, hours, who can edit), in the opener's stack. */
export function gymEditHref(gymUuid: string, stack: GymPageStack): GymEditHref {
  return {
    pathname: inStack(stack, { root: '/gyms/edit', boards: '/boards/gyms/edit', gymMap: '/gym-map/edit' }),
    params: { gymUuid },
  };
}

export type GymAnalyticsHref = {
  pathname: '/gyms/analytics' | '/boards/gyms/analytics' | '/gym-map/analytics';
  params: { gymUuid: string };
};

/** The gym's insights for its staff, in the opener's stack. */
export function gymAnalyticsHref(gymUuid: string, stack: GymPageStack): GymAnalyticsHref {
  return {
    pathname: inStack(stack, {
      root: '/gyms/analytics',
      boards: '/boards/gyms/analytics',
      gymMap: '/gym-map/analytics',
    }),
    params: { gymUuid },
  };
}

/** `?add=1` on the gym picks editor: open the add sheet on arrival. */
export const GYM_PICKS_ADD_PARAM = '1';

export type GymPicksHref = {
  pathname: '/gyms/picks' | '/boards/gyms/picks' | '/gym-map/picks';
  params: { gymUuid: string; add?: typeof GYM_PICKS_ADD_PARAM };
};

/** The staff editor for the gym's picks, in the opener's stack. `add` opens its add sheet straight away. */
export function gymPicksHref(gymUuid: string, stack: GymPageStack, options: { add?: boolean } = {}): GymPicksHref {
  return {
    pathname: inStack(stack, { root: '/gyms/picks', boards: '/boards/gyms/picks', gymMap: '/gym-map/picks' }),
    params: { gymUuid, ...(options.add ? { add: GYM_PICKS_ADD_PARAM } : {}) },
  };
}

export type GymNoticeHref = {
  pathname: '/gyms/notice' | '/boards/gyms/notice' | '/gym-map/notice';
  params: { gymUuid: string };
};

/** Where staff write the gym's notice, in the opener's stack. */
export function gymNoticeHref(gymUuid: string, stack: GymPageStack): GymNoticeHref {
  return {
    pathname: inStack(stack, { root: '/gyms/notice', boards: '/boards/gyms/notice', gymMap: '/gym-map/notice' }),
    params: { gymUuid },
  };
}

export type GymBeaconsHref = {
  pathname: '/gyms/beacons' | '/boards/gyms/beacons' | '/gym-map/beacons';
  params: { gymUuid: string };
};

/** Where staff register the gym's beacons and other Bluetooth devices, in the opener's stack. */
export function gymBeaconsHref(gymUuid: string, stack: GymPageStack): GymBeaconsHref {
  return {
    pathname: inStack(stack, { root: '/gyms/beacons', boards: '/boards/gyms/beacons', gymMap: '/gym-map/beacons' }),
    params: { gymUuid },
  };
}
