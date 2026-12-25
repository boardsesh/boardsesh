import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LAUNCH_PROMPT_ROUTES,
  noteLaunchPrompt,
  resetLaunchPromptsForTests,
  wasLaunchPromptShown,
  wasOtherLaunchPromptShown,
} from '../launch-prompts';

beforeEach(resetLaunchPromptsForTests);

describe('the prompts of one launch', () => {
  it('tells a prompt about the others and not about itself', () => {
    expect(wasOtherLaunchPromptShown('climbLaterIntro')).toBe(false);
    noteLaunchPrompt('climbLaterIntro');
    expect(wasOtherLaunchPromptShown('climbLaterIntro')).toBe(false);
    expect(wasLaunchPromptShown('climbLaterIntro')).toBe(true);
    noteLaunchPrompt('route');
    expect(wasOtherLaunchPromptShown('climbLaterIntro')).toBe(true);
  });
});

describe('the pages a launch gate opens', () => {
  it.each([
    'components/onboarding/ConsentGate.tsx',
    'components/onboarding/OnboardingGate.tsx',
    'components/board-look/BoardLookStepGate.tsx',
    'components/integrations/MoonBoardImportInviteGate.tsx',
    'components/logbook-import/LogbookImportOfferGate.tsx',
    'components/offline/SendRecoveryGate.tsx',
    'components/qa/QaTesterGate.tsx',
  ])('are all listed: %s', (path) => {
    const source = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    const opened = [...source.matchAll(/router\.(?:push|replace)\(\s*(?:\{\s*pathname:\s*)?'\/([\w-]+)/g)];
    // OnboardingGate opens the board picker through a helper, and the session flag knows that one.
    expect(opened.length > 0 || path.endsWith('OnboardingGate.tsx')).toBe(true);
    for (const [, route] of opened) {
      expect(LAUNCH_PROMPT_ROUTES).toContain(route);
    }
  });
});

describe('the Climb later introduction', () => {
  it('is not in the app that takes screenshots or runs a smoke test', () => {
    const root = readFileSync(new URL('../../application-root.tsx', import.meta.url), 'utf8');
    expect(root.match(/<ClimbLaterIntroGate/g)).toHaveLength(1);
    expect(root).toContain('{!integrationSmoke && <ClimbLaterIntroGate />}');
  });
});
