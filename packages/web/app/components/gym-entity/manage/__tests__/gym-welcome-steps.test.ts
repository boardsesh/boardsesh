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

  it('ends with Share your gym when the gym has a poster, which never counts towards progress', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 1,
      hasBranding: true,
      boardCount: 2,
      nonOwnerMemberCount: 1,
      hasPoster: true,
    });
    expect(steps.map((step) => step.key)).toEqual([...GYM_CHECKLIST_STEP_ORDER, 'share']);
    expect(steps.at(-1)).toEqual({ key: 'share', done: null });
    // Every setup step done is "all done": the share step has nothing to finish.
    expect(completedChecklistCount(steps)).toBe(4);
    expect(trackedChecklistCount(steps)).toBe(4);
  });

  it('leaves Share your gym off a gym with no poster (no slug yet)', () => {
    const steps = deriveGymChecklistSteps({
      kioskCount: 0,
      hasBranding: false,
      boardCount: 0,
      nonOwnerMemberCount: 0,
      hasPoster: false,
    });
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
