// The gym funnel event contract (epic #4372 Tier 1, issue #4374).
//
// One climber-facing journey — find a gym, scan the QR on the wall, land on the
// gym page, claim it, then manage it — is measured across half a dozen www
// surfaces that ship in separate PRs. Every one of those PRs imports this module
// instead of typing a string literal, because a single character of drift
// (`"Gym Claim CTA Clicked"` vs `"Gym Claim Cta Clicked"`) silently splits the
// funnel into two PostHog events that nobody notices until the funnel is read.
//
// Why here and not in `events.ts`: `SHARED_EVENTS` is scoped to events fired by
// BOTH web and mobile, and that scoping is what makes it useful. Every event
// below is www-only — the gym directory, claim flow, and manage console have no
// mobile counterpart — so they live in their own module. Keeping them out of
// `events.ts` also keeps this file conflict-free while the sibling gym PRs land.
//
// The contract in one paragraph:
//
//  * Names live in `GYM_FUNNEL_EVENTS`. Never inline the string.
//  * Props are produced by the builders below, which return `{ name, properties }`
//    TOGETHER. A caller physically cannot pair one event's props with another
//    event's name, which is the failure mode a bare name constant still allows.
//  * Property VALUES are identifiers, not copy. They are never translated, never
//    title-cased, never derived from user input. `queryLength` is a number
//    because the search text itself must not leave the browser.
//  * No location precision, ever. `hasGeo` is a boolean and nothing in this
//    module accepts or emits latitude, longitude, or accuracy in any shape.
//  * Every property value is `string | number | boolean`. Web's `track()`
//    (packages/web/app/lib/analytics.ts) types properties as
//    `AllowedPropertyValues = string | number | boolean | null | undefined`, so
//    an array or a nested object is a compile error at the call site — flatten
//    it in the builder instead. See `gymDirectorySearched`, which is why this
//    rule is written down.
//
// Two amendments to #4374's literal wording, both documented at the type they
// affect: `admin_review` (not `admin_sent`), and the three `GymPageCta` members
// that have no call site. Full write-up: docs/analytics/gym-funnel-analytics.md.

import type { AnalyticsPropertyValue } from './client';
import type { GymPageQrMedium, GymQrMedium } from './qr-landing';

// The QR landing param contract lives in qr-landing.ts; re-exported here so every
// existing `./gym-funnel` import keeps working.
export {
  GYM_QR_MEDIUMS,
  GYM_QR_SRC_PARAM,
  GYM_QR_MEDIUM_PARAM,
  GYM_QR_SRC_VALUE,
  GYM_PAGE_QR_MEDIUMS,
  parseQrLanding,
  parseGymQrLanding,
  buildGymQrHref,
  stripGymQrParams,
  type GymQrMedium,
  type GymPageQrMedium,
  type GymPageQrLanding,
  type GymQrSearchParams,
  type GymQrLanding,
} from './qr-landing';

/**
 * Canonical event names. `as const` so the values are literal types and a typo
 * at a call site is a compile error rather than a new PostHog event.
 */
export const GYM_FUNNEL_EVENTS = {
  ClaimCtaClicked: 'Gym Claim CTA Clicked',
  ClaimSubmitted: 'Gym Claim Submitted',
  ClaimResult: 'Gym Claim Result',
  QrScanned: 'Gym QR Scanned',
  PageCtaClicked: 'Gym Page CTA Clicked',
  DirectorySearched: 'Gym Directory Searched',
  ManageTabViewed: 'Gym Manage Tab Viewed',
  OpenInAppClicked: 'Gym Open In App Clicked',
} as const;

export type GymFunnelEventKey = keyof typeof GYM_FUNNEL_EVENTS;
export type GymFunnelEventName = (typeof GYM_FUNNEL_EVENTS)[GymFunnelEventKey];

/**
 * Whether the climber was authenticated when the claim CTA was clicked. The
 * split is the point of the event: a signed-out majority means the claim flow is
 * losing people at the auth wall rather than at the claim form.
 */
export type GymClaimViewerState = 'signed-in' | 'signed-out';

/**
 * Where the claim CTA the climber clicked was rendered.
 *
 *  - `gym-page`      — packages/web/app/gym/[gym_slug]/gym-claim-cta.tsx
 *  - `preview-sheet` — packages/web/app/components/gym-entity/gym-detail.tsx
 *                      (the gym preview sheet opened from a board page)
 *  - `directory-footer` — packages/web/app/gyms/gym-directory-claim-link.tsx,
 *                      the one closing prompt under the directory list. It was
 *                      `directory-card` while the prompt sat on every result
 *                      row; the prompt now renders ONCE per page, so the old
 *                      name would keep counting a per-row impression surface
 *                      that no longer exists. A rename, not an alias, because
 *                      the click rate of 24 prompts and the click rate of one
 *                      are not the same number and must not be averaged.
 *  - `similar-gyms`  — packages/web/app/components/gym-entity/similar-gym-suggestions.tsx
 *                      (the duplicate-check list inside the create-gym form).
 *                      NOT in #4374's list; added because the call site is real
 *                      and folding it into the directory would mix "browsing
 *                      the directory" with "about to create a duplicate".
 *  - `similar-gyms-refusal` — Claim on a gym listed in the "Is it one of these?"
 *                      dialog, shown when createGym refuses a gym that looks
 *                      listed (GYM_SIMILAR_EXISTS). Its own value, not
 *                      `similar-gyms`: the climber already pressed Save, so a
 *                      claim here is a duplicate the server stopped, not one
 *                      the live suggestions caught.
 *  - `gym-page-header` — "Run this gym? Claim it" in the run-by line under the
 *                      gym page's H1 (packages/web/app/gym/[gym_slug]/gym-run-by-line.tsx).
 *                      Its own value, not `gym-page`: the call-out and the line
 *                      sit on the same page, and the point of the line is to
 *                      learn whether a claim offer in the first screen is found.
 *  - `directory-result` — the Claim this gym button a result card carries in
 *                      the directory's claim mode (`/gyms?claim=1`). Per gym,
 *                      so `gymUuid` is set. Not the retired `directory-card`,
 *                      which counted a prompt on every row of every visit.
 *  - `manage-lock`   — Claim this gym on the manage page's "you can't edit this
 *                      gym" state (packages/web/app/gym/[gym_slug]/manage/manage-no-access-actions.tsx).
 *  - `app-gym-list`  — Claim this gym on an expanded row of the app's gym map list.
 *  - `app-gym-page`  — the claim card and "Run this gym? Claim it" on the app's gym page.
 *
 * The two `app-` values are the only ones the app fires; every other one is www.
 */
export type GymClaimPlacement =
  | 'gym-page'
  | 'preview-sheet'
  | 'directory-footer'
  | 'similar-gyms'
  | 'similar-gyms-refusal'
  | 'gym-page-header'
  | 'directory-result'
  | 'manage-lock'
  | 'app-gym-list'
  | 'app-gym-page';

/**
 * Which proof path the claimant submitted. Mirrors the `GymClaimMethod` GraphQL
 * enum (packages/shared-schema/src/schema/gyms.ts): `domain` = verified control
 * of an email on the gym's website domain, `admin` = queued for human review.
 */
export type GymClaimSubmitMethod = 'domain' | 'admin';

/**
 * What the backend did with the claim.
 *
 * AMENDMENT TO #4374: the issue writes this union as
 * `'email_sent' | 'approved' | 'admin_sent' | 'error'`. There is no `admin_sent`
 * anywhere in the system. The GraphQL enum `GymClaimRequestStatus`
 * (packages/shared-schema/src/schema/gyms.ts) declares `email_sent`,
 * `admin_review`, `approved`, and the resolver
 * (packages/backend/src/graphql/resolvers/social/gym-claims.ts) returns
 * `{ status: 'admin_review' }`. Shipping `admin_sent` would mean every call site
 * had to remap a value it already holds, and any site that forgot would emit a
 * status that matches nothing in the backend. We ship the backend's spelling.
 *
 * `error` is ours, not the backend's: the mutation threw or the network failed,
 * so no `GymClaimRequestStatus` exists to report.
 */
export type GymClaimResultStatus = 'email_sent' | 'approved' | 'admin_review' | 'error';

/**
 * Secondary CTAs on the public gym page. Claiming has its own three events, so
 * it is deliberately absent here.
 *
 * AMENDMENT TO #4374 — the issue lists
 * `'install' | 'follow' | 'kiosk' | 'website' | 'directions' | 'report-duplicate' | 'report-listing'`.
 * Three are dropped because shipping a member with no call site creates a value
 * that can never appear in PostHog, which reads as a broken breakdown:
 *
 *  - `install` — installing is NOT a `Gym Page CTA Clicked`. It stays on
 *    `App Install Click`, the event the five existing web call sites (home page,
 *    Capacitor retirement screen) already fire, so the install funnel is one
 *    funnel rather than two that have to be unioned.
 *
 *    The gym-page install CTA (PR9 of this epic) fires
 *    `{ platform, source, placement: 'gym-page', gymSlug }`. `source` keeps its
 *    existing meaning and values (`'google-play'`, `'app-store'`, …)
 *    UNCHANGED — PH-13's install-source breakdown is grouped by it and has to
 *    stay comparable across this change — and `placement` + `gymSlug` are added
 *    alongside it. #4374's AC2 describes only the two new properties; it is not
 *    asking for `source` to be repurposed.
 *
 *    `App Install Click` has no native counterpart, so its builder does NOT
 *    belong in this shared package. www's lands in
 *    packages/web/app/lib/app-install-event.ts; the browser app's store prompt
 *    has its own in packages/mobile/src/lib/store-links.ts.
 *  - `directions` — there is no directions CTA on the gym page. The address is
 *    rendered as plain text (gym/[gym_slug]/page.tsx), not a map link.
 *  - `report-listing` — belongs to #4385 and is out of scope for this epic tier.
 *    Report-a-DUPLICATE is a different, existing CTA and is kept.
 *
 * `report-problem` is Report a problem (the gym's own button or a board row's
 * flag), which replaces Report a duplicate while the `directory-reports` flag is
 * on. `report-duplicate` keeps its call site for as long as the flag can be off.
 *
 * `manage` (GymPageManageButton, editors only) is also a real gym-page button
 * but is intentionally not a member: it is not part of #4374's vocabulary, and
 * it is an owner action rather than a step in the discovery funnel. Add it here
 * with its own comment if a later PR needs it measured.
 */
export type GymPageCta = 'follow' | 'kiosk' | 'website' | 'report-duplicate' | 'report-problem';

/**
 * Tabs of the gym management console.
 *
 * SOURCE OF TRUTH: `VALID_TABS` in
 * packages/web/app/gym/[gym_slug]/manage/manage-gym-content.tsx. The union is
 * RESTATED rather than imported because a shared package must never depend on
 * `packages/web`. Keep the two in sync — adding a tab there without adding it
 * here is a compile error at the call site, which is the intended nudge.
 */
export type GymManageTabName =
  | 'overview'
  | 'kiosks'
  | 'insights'
  | 'branding'
  | 'profile'
  | 'boards'
  | 'members'
  | 'comments';

/**
 * A name paired with the exact properties that name expects. Builders return
 * this so a caller cannot hand one event's props to another event's name.
 */
export type GymFunnelPayload<
  TName extends GymFunnelEventName,
  TProperties extends Record<string, AnalyticsPropertyValue>,
> = {
  name: TName;
  properties: TProperties;
};

export type GymClaimCtaClickedInput = {
  placement: GymClaimPlacement;
  viewerState: GymClaimViewerState;
  /**
   * The gym the click was about, or `null` where the surface is not about one
   * gym. `directory-footer` is the only such surface: it is a single prompt
   * under a list of 24 gyms. `null` rather than a dropped key — the property
   * stays present on every claim click, so a PostHog breakdown reads "no gym"
   * instead of silently excluding the whole directory.
   */
  gymUuid: string | null;
};

export type GymClaimSubmittedInput = {
  method: GymClaimSubmitMethod;
  gymUuid: string;
};

export type GymClaimResultInput = {
  status: GymClaimResultStatus;
  gymUuid: string;
};

export type GymQrScannedInput = {
  medium: GymQrMedium;
  /** Slug of the gym page the scan landed on — this event only fires on `/gym/[gym_slug]`. */
  gymSlug: string;
};

export type GymPageCtaClickedInput = {
  cta: GymPageCta;
  gymUuid: string;
};

export type GymManageTabViewedInput = {
  tab: GymManageTabName;
};

export type GymDirectorySearchedInput = {
  /** Length of the typed query, never the query text — search terms stay in the browser. */
  queryLength: number;
  /** Board-type filter selection. Serialised to a sorted comma-joined string on the way out. */
  boardTypes: string[];
  /** Whether the search used the climber's location. A boolean and only ever a boolean. */
  hasGeo: boolean;
  resultsCount: number;
};

export function gymClaimCtaClicked(
  input: GymClaimCtaClickedInput,
): GymFunnelPayload<
  typeof GYM_FUNNEL_EVENTS.ClaimCtaClicked,
  { placement: GymClaimPlacement; viewerState: GymClaimViewerState; gymUuid: string | null }
> {
  return {
    name: GYM_FUNNEL_EVENTS.ClaimCtaClicked,
    properties: {
      placement: input.placement,
      viewerState: input.viewerState,
      gymUuid: input.gymUuid,
    },
  };
}

export function gymClaimSubmitted(
  input: GymClaimSubmittedInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.ClaimSubmitted, { method: GymClaimSubmitMethod; gymUuid: string }> {
  return {
    name: GYM_FUNNEL_EVENTS.ClaimSubmitted,
    properties: {
      method: input.method,
      gymUuid: input.gymUuid,
    },
  };
}

// `method` is deliberately NOT repeated here — #4374's contract is
// `{gymUuid, status}`, and PostHog funnels can break a step down by a previous
// step's property, so the path is already recoverable from the paired
// `Gym Claim Submitted`. The one case that loses resolution is `status: 'error'`,
// which cannot say on its own which path threw; add `method` back if that
// breakdown is ever actually needed.
export function gymClaimResult(
  input: GymClaimResultInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.ClaimResult, { status: GymClaimResultStatus; gymUuid: string }> {
  return {
    name: GYM_FUNNEL_EVENTS.ClaimResult,
    properties: {
      status: input.status,
      gymUuid: input.gymUuid,
    },
  };
}

export function gymQrScanned(
  input: GymQrScannedInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.QrScanned, { medium: GymQrMedium; gymSlug: string }> {
  return {
    name: GYM_FUNNEL_EVENTS.QrScanned,
    properties: {
      medium: input.medium,
      gymSlug: input.gymSlug,
    },
  };
}

export function gymPageCtaClicked(
  input: GymPageCtaClickedInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.PageCtaClicked, { cta: GymPageCta; gymUuid: string }> {
  return {
    name: GYM_FUNNEL_EVENTS.PageCtaClicked,
    properties: {
      cta: input.cta,
      gymUuid: input.gymUuid,
    },
  };
}

// `tab` and nothing else, per #4374. A gym identifier on an owner-only console
// view would tie a named gym to one operator's navigation, which is scope this
// event was never asked to carry.
export function gymManageTabViewed(
  input: GymManageTabViewedInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.ManageTabViewed, { tab: GymManageTabName }> {
  return {
    name: GYM_FUNNEL_EVENTS.ManageTabViewed,
    properties: {
      tab: input.tab,
    },
  };
}

/**
 * The one builder that transforms rather than copies.
 *
 * `boardTypes` arrives as an array and leaves as a SORTED, comma-joined string.
 * Web's `track()` types its properties as
 * `string | number | boolean | null | undefined`, so the array cannot be handed
 * over as-is — flattening here is what makes the value expressible at all.
 * Sorting makes `['tension','kilter']` and `['kilter','tension']` the same
 * PostHog value so one filter combination is one row instead of N! rows.
 *
 * An empty selection becomes `''`, not `undefined`: an empty string is a real
 * "searched with no board filter" bucket, while `undefined` is stripped by
 * `sanitizeForPosthog` and the property disappears from those events entirely,
 * making "no filter" indistinguishable from "instrumentation missing".
 */
export function gymDirectorySearched(
  input: GymDirectorySearchedInput,
): GymFunnelPayload<
  typeof GYM_FUNNEL_EVENTS.DirectorySearched,
  { queryLength: number; boardTypes: string; hasGeo: boolean; resultsCount: number }
> {
  return {
    name: GYM_FUNNEL_EVENTS.DirectorySearched,
    properties: {
      queryLength: input.queryLength,
      boardTypes: [...input.boardTypes].sort().join(','),
      hasGeo: input.hasGeo,
      resultsCount: input.resultsCount,
    },
  };
}

export type GymOpenInAppClickedInput = {
  /** The CANONICAL slug of the gym page the button sits on, as `App Install Click` reports it. */
  gymSlug: string;
  /** The printed code this visit came off (`?src=qr&medium=…`), or `null` for a plain visit. */
  qrMedium: GymPageQrMedium | null;
  /** The board types listed on the gym page. Serialised to a sorted comma-joined string on the way out. */
  boardTypes: readonly string[];
};

/** `qrMedium` is present only after a scan, so the payload is one of two shapes. */
export type GymOpenInAppClickedProperties =
  | { gymSlug: string; boardTypes: string }
  | { gymSlug: string; boardTypes: string; qrMedium: GymPageQrMedium };

/**
 * "Open in Boardsesh" on the gym page, for a climber who already has the app.
 *
 * It answers the question `Gym QR Scanned` alone cannot: how many scanners could
 * not install because they already had the app. Same `gymSlug` and `qrMedium` as
 * `App Install Click` from the same page (`GymInstallCta`), so the two taps read
 * in one breakdown, and the same rule for a plain visit: `qrMedium` is left out,
 * not sent as `null`, so every value stays `string | number | boolean`.
 * `boardTypes` follows `gymDirectorySearched`: sorted and comma-joined, de-duplicated,
 * `''` for a gym with no listed boards.
 *
 * The tap is counted, not the outcome: a phone without the app opens nothing,
 * and the page cannot tell.
 */
export function gymOpenInAppClicked(
  input: GymOpenInAppClickedInput,
): GymFunnelPayload<typeof GYM_FUNNEL_EVENTS.OpenInAppClicked, GymOpenInAppClickedProperties> {
  const base = { gymSlug: input.gymSlug, boardTypes: [...new Set(input.boardTypes)].sort().join(',') };
  return {
    name: GYM_FUNNEL_EVENTS.OpenInAppClicked,
    properties: input.qrMedium ? { ...base, qrMedium: input.qrMedium } : base,
  };
}
