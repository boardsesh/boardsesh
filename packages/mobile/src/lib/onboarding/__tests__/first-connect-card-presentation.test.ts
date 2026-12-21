import { describe, expect, it } from 'vitest';
import { firstConnectCardPresentation } from '../first-connect-card-presentation';

describe('firstConnectCardPresentation', () => {
  it('gives a signed-in climber on a gym board the instruction card', () => {
    expect(firstConnectCardPresentation({ isAuthenticated: true, gymUuid: 'gym-1' })).toBe('instruction');
  });

  it("keeps today's connect card on a climber's own board", () => {
    expect(firstConnectCardPresentation({ isAuthenticated: true, gymUuid: null })).toBe('connect');
    expect(firstConnectCardPresentation({ isAuthenticated: true, gymUuid: undefined })).toBe('connect');
  });

  it("keeps today's connect card for a signed-out climber, gym board or not", () => {
    expect(firstConnectCardPresentation({ isAuthenticated: false, gymUuid: 'gym-1' })).toBe('connect');
    expect(firstConnectCardPresentation({ isAuthenticated: false, gymUuid: null })).toBe('connect');
  });
});
