// One entry in the flag catalog (`FEATURE_FLAG_DEFINITIONS` in
// feature-flags-provider.tsx). The catalog drives the live PostHog read and the
// tester-only Feature Flags settings screen, which lists every entry.
export type FeatureFlagDefinition = {
  key: string;
  label: string;
  description: string;
  /** Shipped boolean default, also displayed by the tester override screen. */
  defaultEnabled?: boolean;
  /**
   * Declares this a multivariate flag: PostHog resolves it to one of these
   * strings (or nothing, when unresolved) instead of a boolean. Omit for a
   * plain on/off flag.
   */
  variants?: readonly string[];
  /**
   * This flag decides something whose LEGALITY depends on where the device is,
   * not just whether a feature looks finished — so a tester must not be able to
   * force it on in a production build.
   *
   * The on-device override normally wins over PostHog, which is the whole point
   * of the tester screen. For a policy-controlled flag that is a hole: testers
   * ship on the same store binaries as everyone else, so an override travels to
   * a region where the behaviour it unlocks violates store policy, and PostHog
   * — the layer that actually knows the region — is overruled. Marking the flag
   * here makes the override apply in `__DEV__` builds only (QA still exercises
   * the path in a dev client) and be ignored in production, where PostHog stays
   * authoritative. See `donation-links-v2` and docs/operations/feature-flags.md.
   */
  policyControlled?: boolean;
};
