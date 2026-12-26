// The prompts the app puts up by itself, so that one launch brings one of them.
// Process memory only: a new launch starts clean.
//
// The older gates keep their own order and do not all read this. What it holds
// for all of them: the Climb later introduction (#6002) stays away once another
// prompt has been up, and no other one lands on top of the introduction, but for
// the Chinese translation dialog.

/** `link`: not a prompt, but it takes the climber somewhere just the same. */
export type LaunchPrompt = 'climbLaterIntro' | 'referral' | 'chineseTranslation' | 'route' | 'link';

/**
 * The first path segment of every page a launch gate opens. A visit to one
 * counts whoever opened it. `launch-prompts.test.ts` reads the gates and fails
 * when one of them opens a page that is not here. The board picker is left out:
 * climbers open it all day, and `wasFirstBoardPickerShownThisLaunch` knows the
 * gate's own.
 */
export const LAUNCH_PROMPT_ROUTES: ReadonlySet<string> = new Set([
  'privacy-consent',
  'onboarding',
  'moonboard-import',
  'send-recovery',
  'qa',
]);

const shown = new Set<LaunchPrompt>();

/** Called just before the prompt goes up. */
export function noteLaunchPrompt(prompt: LaunchPrompt): void {
  shown.add(prompt);
}

export function wasLaunchPromptShown(prompt: LaunchPrompt): boolean {
  return shown.has(prompt);
}

export function wasOtherLaunchPromptShown(than: LaunchPrompt): boolean {
  return [...shown].some((prompt) => prompt !== than);
}

/** Test seam: a cold start. */
export function resetLaunchPromptsForTests(): void {
  shown.clear();
}
