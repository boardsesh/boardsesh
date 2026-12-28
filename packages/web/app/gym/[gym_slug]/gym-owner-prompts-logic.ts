// Pure selection of which owner-facing setup prompts the public gym page shows.
// Framework-free so the gating matrix (canEdit × content present/absent) is
// unit-testable without rendering. Each setup prompt maps to a missing piece of
// the gym's public page and deep-links into the matching manage-console tab.
// "Share your gym" is the exception: it links to the QR poster and has no done
// state (nothing on the page can tell whether a poster went up), so it shows
// for as long as the gym has boards for climbers to find.

export type OwnerPromptKey = 'boards' | 'hours' | 'description' | 'kiosk' | 'branding' | 'share';

/** The prompts that deep-link into a manage-console tab. */
export type OwnerSetupPromptKey = Exclude<OwnerPromptKey, 'share'>;

/** Which manage-console tab each setup prompt deep-links to. */
export const OWNER_PROMPT_TAB: Record<OwnerSetupPromptKey, 'boards' | 'profile' | 'kiosks' | 'branding'> = {
  boards: 'boards',
  hours: 'profile',
  description: 'profile',
  kiosk: 'kiosks',
  branding: 'branding',
};

export type OwnerPromptsInput = {
  /** Only editors get setup prompts — a non-owner viewer sees none. */
  canEdit: boolean;
  /** At least one board is linked to the gym. */
  hasBoards: boolean;
  /** Opening hours are filled in. */
  hasHours: boolean;
  /** A description is filled in. */
  hasDescription: boolean;
  /** A default kiosk exists for the gym. */
  hasKiosk: boolean;
  /** A logo or any brand colour is set. */
  hasBranding: boolean;
};

/** Where a prompt links on the public page of the gym with this slug. */
export function ownerPromptHref(gymSlug: string, key: OwnerPromptKey): string {
  if (key === 'share') {
    return `/gym/${gymSlug}/poster`;
  }
  return `/gym/${gymSlug}/manage?tab=${OWNER_PROMPT_TAB[key]}`;
}

/**
 * The prompts to show, in display order: link boards, add hours, add a
 * description, put a wall on a TV, add branding, share the gym. Hours and
 * description come early because they're what a climber deciding whether to
 * visit actually reads. A setup prompt appears only when its content is missing;
 * Share appears once there are boards to find. A non-editor gets none.
 */
export function ownerPromptsToShow(input: OwnerPromptsInput): OwnerPromptKey[] {
  if (!input.canEdit) {
    return [];
  }
  const prompts: OwnerPromptKey[] = [];
  if (!input.hasBoards) {
    prompts.push('boards');
  }
  if (!input.hasHours) {
    prompts.push('hours');
  }
  if (!input.hasDescription) {
    prompts.push('description');
  }
  if (!input.hasKiosk) {
    prompts.push('kiosk');
  }
  if (!input.hasBranding) {
    prompts.push('branding');
  }
  if (input.hasBoards) {
    prompts.push('share');
  }
  return prompts;
}
