import { describe, expect, it } from 'vitest';
import { isMiniPlayerButtonAvailable } from '../mini-player-button-availability';

const everything = {
  inTimedBlock: false,
  mirror: true,
  signedIn: true,
  isDraft: false,
  angleAdjustable: true,
  playerRouteUp: false,
  tablet: true,
};

describe('isMiniPlayerButtonAvailable', () => {
  const ids = ['next', 'previous', 'mirror', 'climbLater', 'wallDisplay', 'queue', 'share', 'angle'] as const;

  it('offers every button on a mirroring, adjustable board for a signed-in climber', () => {
    expect(ids.every((id) => isMiniPlayerButtonAvailable(id, everything))).toBe(true);
  });

  it('drops ⏮ ⏭ in a timed workout block', () => {
    const state = { ...everything, inTimedBlock: true };
    expect(isMiniPlayerButtonAvailable('next', state)).toBe(false);
    expect(isMiniPlayerButtonAvailable('previous', state)).toBe(false);
    expect(isMiniPlayerButtonAvailable('climbLater', state)).toBe(true);
  });

  it('drops Mirror on a board that cannot mirror and Angle on a fixed-angle board', () => {
    expect(isMiniPlayerButtonAvailable('mirror', { ...everything, mirror: false })).toBe(false);
    expect(isMiniPlayerButtonAvailable('angle', { ...everything, angleAdjustable: false })).toBe(false);
  });

  it('offers Wall display on a tablet only (the open Duo is a phone)', () => {
    expect(isMiniPlayerButtonAvailable('wallDisplay', everything)).toBe(true);
    expect(isMiniPlayerButtonAvailable('wallDisplay', { ...everything, tablet: false })).toBe(false);
    expect(isMiniPlayerButtonAvailable('climbLater', { ...everything, tablet: false })).toBe(true);
  });

  it('drops Angle and Wall display while the player route is up, and nothing else', () => {
    const state = { ...everything, playerRouteUp: true };
    expect(isMiniPlayerButtonAvailable('wallDisplay', state)).toBe(false);
    expect(isMiniPlayerButtonAvailable('angle', state)).toBe(false);
    expect(isMiniPlayerButtonAvailable('mirror', state)).toBe(true);
    expect(isMiniPlayerButtonAvailable('climbLater', state)).toBe(true);
  });

  it('drops Climb later and Queue when signed out, and Share on a draft', () => {
    const signedOut = { ...everything, signedIn: false };
    expect(isMiniPlayerButtonAvailable('climbLater', signedOut)).toBe(false);
    expect(isMiniPlayerButtonAvailable('queue', signedOut)).toBe(false);
    expect(isMiniPlayerButtonAvailable('share', signedOut)).toBe(true);
    expect(isMiniPlayerButtonAvailable('share', { ...everything, isDraft: true })).toBe(false);
  });
});
