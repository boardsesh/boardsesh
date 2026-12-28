import { describe, expect, it } from 'vite-plus/test';
import {
  deriveGymChecklistSteps,
  completedChecklistCount,
  trackedChecklistCount,
  GYM_CHECKLIST_STEP_ORDER,
  CHECKLIST_STEP_TAB,
} from '../gym-welcome-steps';

describe('deriveGymChecklistSteps', () => {
  it('marks every step undone for a brand-new gym', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 0,
      hasBranding: false,
      boardCount: 0,
      nonOwnerMemberCount: 0,
    });
    expect(steps.map((step) => step.key)).toEqual(GYM_CHECKLIST_STEP_ORDER);
    expect(steps.every((step) => !step.done)).toBe(true);
    expect(completedChecklistCount(steps)).toBe(0);
  });

  it('marks each step done from its own data source', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 2,
      hasBranding: true,
      boardCount: 3,
      nonOwnerMemberCount: 1,
    });
    expect(steps.every((step) => step.done)).toBe(true);
    expect(completedChecklistCount(steps)).toBe(4);
  });

  it('treats a positive count as done and zero as undone, per step', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 1,
      hasBranding: false,
      boardCount: 0,
      nonOwnerMemberCount: 5,
    });
    const byKey = Object.fromEntries(steps.map((step) => [step.key, step.done]));
    expect(byKey.kiosk).toBe(true);
    expect(byKey.branding).toBe(false);
    expect(byKey.boards).toBe(false);
    expect(byKey.members).toBe(true);
  });

  it('an owner-only gym (no non-owner members) leaves the crew step undone', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 0,
      hasBranding: false,
      boardCount: 0,
      nonOwnerMemberCount: 0,
    });
    expect(steps.find((step) => step.key === 'members')?.done).toBe(false);
  });

  const ALL_SET_UP = { kioskCount: 1, hasBranding: true, boardCount: 2, nonOwnerMemberCount: 1 };

  it('ends with Share your gym for a public gym with a slug, which never counts towards progress', () => {
    const steps = deriveGymChecklistSteps({ ...ALL_SET_UP, slug: 'crux', isPublic: true });
    expect(steps.map((step) => step.key)).toEqual([...GYM_CHECKLIST_STEP_ORDER, 'share']);
    expect(steps.at(-1)).toEqual({ key: 'share', done: null, href: '/gym/crux/poster' });
    // Every setup step done is "all done": the share step has nothing to finish.
    expect(completedChecklistCount(steps)).toBe(4);
    expect(trackedChecklistCount(steps)).toBe(4);
  });

  it.each([
    ['a private gym', { slug: 'crux', isPublic: false }],
    ['a slug-less gym reached by its uuid', { slug: null, isPublic: true }],
    ['a gym with a blank slug', { slug: '  ', isPublic: true }],
  ])('leaves Share your gym off %s', (_label, gym) => {
    const steps = deriveGymChecklistSteps({ ...ALL_SET_UP, ...gym });
    expect(steps.some((step) => step.key === 'share')).toBe(false);
  });

  it('maps each step to its manage-console tab', () => {
    expect(CHECKLIST_STEP_TAB).toEqual({
      kiosk: 'kiosks',
      branding: 'branding',
      boards: 'boards',
      members: 'members',
    });
  });
});
