// Pure done-state derivation for the manage-console welcome checklist. Kept
// framework-free so the derivation is unit-testable without rendering. The card
// mounts these steps at the top of the manage content. The four setup steps
// deep-link to the matching tab and show a done/undone state from data already
// on the page. "Share your gym" links to the QR poster and has no done state:
// nothing on the page can tell whether a poster went up, so it never counts
// towards the progress line and stays until the card is dismissed.

export type GymChecklistStepKey = 'kiosk' | 'branding' | 'boards' | 'members' | 'share';

/** The setup steps, each answered by data on the page. */
export type GymChecklistSetupStepKey = Exclude<GymChecklistStepKey, 'share'>;

/** The manage-tab query param each setup step deep-links to. */
export const CHECKLIST_STEP_TAB: Record<GymChecklistSetupStepKey, 'kiosks' | 'branding' | 'boards' | 'members'> = {
  kiosk: 'kiosks',
  branding: 'branding',
  boards: 'boards',
  members: 'members',
};

/** The setup steps in checklist order. "Share your gym" follows them when the gym has a poster. */
export const GYM_CHECKLIST_STEP_ORDER: GymChecklistSetupStepKey[] = ['kiosk', 'branding', 'boards', 'members'];

export type GymChecklistInput = {
  kioskCount: number;
  /** A logo or any brand colour counts as branding set. */
  hasBranding: boolean;
  boardCount: number;
  /** Members other than the owner (an owner-only gym has no crew yet). */
  nonOwnerMemberCount: number;
  /**
   * The gym's slug and whether it is public. "Share your gym" is offered only
   * for a public gym with a slug: the poster's code points at the public page,
   * and the poster route is addressed by slug (a gym reached by uuid has none).
   */
  slug?: string | null;
  isPublic?: boolean;
};

export type GymChecklistStep =
  | { key: GymChecklistSetupStepKey; done: boolean }
  /** No done state: the page can't see a poster on a wall. `href` is the gym's poster. */
  | { key: 'share'; done: null; href: string };

/** Derive the done/undone state of each checklist step from manage-page data. */
export function deriveGymChecklistSteps(input: GymChecklistInput): GymChecklistStep[] {
  const done: Record<GymChecklistSetupStepKey, boolean> = {
    kiosk: input.kioskCount > 0,
    branding: input.hasBranding,
    boards: input.boardCount > 0,
    members: input.nonOwnerMemberCount > 0,
  };
  const steps: GymChecklistStep[] = GYM_CHECKLIST_STEP_ORDER.map((key) => ({ key, done: done[key] }));
  const slug = input.slug?.trim();
  if (input.isPublic && slug) {
    steps.push({ key: 'share', done: null, href: `/gym/${encodeURIComponent(slug)}/poster` });
  }
  return steps;
}

/** How many steps are complete. */
export function completedChecklistCount(steps: GymChecklistStep[]): number {
  return steps.filter((step) => step.done === true).length;
}

/** How many steps have a done state at all: the progress line's total. */
export function trackedChecklistCount(steps: GymChecklistStep[]): number {
  return steps.filter((step) => step.done !== null).length;
}
