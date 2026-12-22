import { getBoardLaunchFlags } from '@boardsesh/board-config/visibility';
import { PARTNER_DEVELOPER_CONSOLE_FLAG } from '@boardsesh/auth-protocol/partner-oauth';

// A flat bag of runtime feature flags. `Record<string, boolean | undefined>` (rather than
// the prior `Record<string, never>`, which made `useFeatureFlag` resolve to
// `never` and was therefore unusable) so consumers can call
// `useFeatureFlag('some-flag')` for any string key and get a `boolean | undefined`
// back. The live value is `undefined` (falsy) until a flag source is wired up, so
// every flag is OFF by default — matching the mobile FeatureFlagsProvider placeholder.
export type FeatureFlags = Record<string, boolean | undefined>;

export const EMPTY_FEATURE_FLAGS: FeatureFlags = {};

// Gates offering MoonBoard's full 0-70° angle range in angle pickers (angle
// drawer, board selector, playlist generator, log-ascent form, propose-change
// form, create-climb form). OFF keeps every picker limited to MOONBOARD_ANGLES
// (25°/40°, the two angles Moon Climbing's own catalog grades) — see
// MOONBOARD_WIDE_ANGLES in @boardsesh/board-config. Nothing server-side
// enforces this restriction (angle is a plain 0-90 bounded int everywhere it's
// validated), so this is purely a UI rollout control, same as every other flag
// here — matching the documented "flags gate the UI entry point only" pattern.
export const MOONBOARD_WIDE_ANGLES_FLAG = 'moonboard-wide-angles';

// Keys read from PostHog by FeatureFlagsProvider. Each must have a matching
// PostHog feature flag; values stay `undefined` (OFF) until that flag resolves.
// Board launch flags come from the capability table's `launchFlag`
// (@boardsesh/board-config), so a newly flagged board is read here without an edit.
export const FEATURE_FLAG_KEYS = [MOONBOARD_WIDE_ANGLES_FLAG, 'short-share-links', ...getBoardLaunchFlags()] as const;

// Gates the developer console at /developers/apps, where a developer registers
// partner OAuth apps (docs/integrations/integration-platform.md, milestone 1.6). Server-side
// and failing closed: with the flag off, or PostHog unreachable, the route is a
// 404. The backend asks the same flag again before every console operation
// (after PARTNER_OAUTH_MODE), so the key lives in @boardsesh/auth-protocol and
// the page and the operations cannot disagree on who is invited.
export const DEVELOPER_CONSOLE_FLAG = PARTNER_DEVELOPER_CONSOLE_FLAG;

// Gates the free `/build-plans` configurator and new-generation links. This is
// the sole release switch for the storefront and new backend generation work.
// Owned orders and the final licence remain readable independently of rollout.
//
// Resolved with `allowAnonymous: true` so signed-out visitors can read the
// storefront. Signed-in evaluations use the same users.id as the backend.
// `FEATURE_FLAG_OVERRIDES=cnc-packs` enables it locally.
export const CNC_PACKS_FLAG = 'cnc-packs';

// Report a problem on boards and gyms (docs/product/directory-reports.md). The
// backend's switch for the whole service: it gates `reportBoard` / `reportGym`
// and every report notice. www reads the same answer, for the same fixed id
// (`DIRECTORY_REPORTS_FLAG_DISTINCT_ID`), to decide whether the entry points
// render at all, so a page never offers a report the server would refuse.
// Fails closed like every server flag. See `isDirectoryReportsEnabled`.
export const DIRECTORY_REPORTS_FLAG = 'directory-reports';

/** The fixed id PostHog evaluates `directory-reports` for, on the backend and here. Not a person. */
export const DIRECTORY_REPORTS_FLAG_DISTINCT_ID = 'system:directory-reports';

// The setup fields on "Set up wrong" (docs/product/directory-reports.md, "The
// `directory-setup-suggestions` flag"). The backend's switch for a suggestion
// changing a board at a gym nobody runs; www reads the same answer, for the same
// fixed id, to decide whether the report dialog shows the fields. Off, the
// dialog is the note-only one. Fails closed like every server flag. See
// `isDirectorySetupSuggestionsEnabled`.
export const DIRECTORY_SETUP_SUGGESTIONS_FLAG = 'directory-setup-suggestions';

/** The fixed id PostHog evaluates `directory-setup-suggestions` for, on the backend and here. Not a person. */
export const DIRECTORY_SETUP_SUGGESTIONS_FLAG_DISTINCT_ID = 'system:directory-setup-suggestions';

// The full-viewport gym map on `/gyms` and its three facet routes (epic #8961,
// slice 6). Read per visitor with `allowAnonymous: true`, so a QA rollout targets
// testers by `distinct_id` and signed-out visitors share one answer. Fails closed:
// off, unresolved or PostHog down, the directory renders today's list page. See
// `resolveGymFinderV2Web`.
export const GYM_FINDER_V2_WEB_FLAG = 'gym-finder-v2-web';

// Keys resolved server-side by `getServerFeatureFlag`, which gate whether a
// route renders at all — a different gate from the client keys above (see
// docs/operations/feature-flags.md). Deliberately kept out of FEATURE_FLAG_KEYS: the
// browser provider would fetch a flag no client component reads.
export const SERVER_FEATURE_FLAG_KEYS = [
  DEVELOPER_CONSOLE_FLAG,
  CNC_PACKS_FLAG,
  DIRECTORY_REPORTS_FLAG,
  DIRECTORY_SETUP_SUGGESTIONS_FLAG,
  GYM_FINDER_V2_WEB_FLAG,
  ...getBoardLaunchFlags(),
] as const;
