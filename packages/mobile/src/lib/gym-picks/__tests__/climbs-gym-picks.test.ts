import { describe, expect, it } from 'vitest';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { climbsGymPicks, isClimbsGymPicksPending, shouldShowClimbsGymPicks } from '../climbs-gym-picks';

function pick(
  boardUuid: string,
  playlistUuid: string,
  overrides: Partial<Pick<GymPickRow, 'shownToViewer' | 'isVisibleToClimbers'>> = {},
): GymPickRow {
  return {
    position: 0,
    fitCount: null,
    angle: null,
    isVisibleToClimbers: true,
    shownToViewer: true,
    ...overrides,
    board: { uuid: boardUuid, name: boardUuid } as GymPickRow['board'],
    playlist: { uuid: playlistUuid, name: playlistUuid, boardType: 'tension', climbCount: 10 },
  };
}

const names = (picks: readonly GymPickRow[]) => picks.map((entry) => entry.playlist.uuid);

describe('climbsGymPicks', () => {
  it("puts this board's picks first, keeping the gym's order inside each group", () => {
    const picks = [pick('kilter', 'k1'), pick('tb2', 't1'), pick('kilter', 'k2'), pick('tb2', 't2')];
    expect(names(climbsGymPicks(picks, 'tb2'))).toEqual(['t1', 't2', 'k1', 'k2']);
  });

  it('shows every gym pick when this board has none of its own', () => {
    const picks = [pick('kilter', 'k1'), pick('moon', 'm1')];
    expect(names(climbsGymPicks(picks, 'tb2'))).toEqual(['k1', 'm1']);
  });

  it('drops what a staff viewer gets but a new climber would not', () => {
    const picks = [
      pick('tb2', 'hidden', { isVisibleToClimbers: false }),
      pick('tb2', 'not-for-you', { shownToViewer: false }),
      pick('tb2', 'intro'),
    ];
    expect(names(climbsGymPicks(picks, 'tb2'))).toEqual(['intro']);
  });

  it('returns nothing for a gym with no picks for this viewer', () => {
    expect(climbsGymPicks([pick('tb2', 'x', { shownToViewer: false })], 'tb2')).toHaveLength(0);
  });
});

describe('shouldShowClimbsGymPicks', () => {
  const showing = { enabled: true, gymUuid: 'gym-1', loaded: true, dismissed: false, pickCount: 2 };

  it('shows on a gym board with picks for this viewer', () => {
    expect(shouldShowClimbsGymPicks(showing)).toBe(true);
  });

  it('stays off once hidden for the gym, on a board with no gym, with no picks, or with the kill switch on', () => {
    expect(shouldShowClimbsGymPicks({ ...showing, dismissed: true })).toBe(false);
    expect(shouldShowClimbsGymPicks({ ...showing, gymUuid: null })).toBe(false);
    expect(shouldShowClimbsGymPicks({ ...showing, pickCount: 0 })).toBe(false);
    expect(shouldShowClimbsGymPicks({ ...showing, enabled: false })).toBe(false);
  });

  it('stays off until the read answers', () => {
    expect(shouldShowClimbsGymPicks({ ...showing, loaded: false })).toBe(false);
  });
});

describe('isClimbsGymPicksPending', () => {
  const pending = { enabled: true, gymUuid: 'gym-1', loaded: false, dismissed: false, reading: true };

  it("holds the slot on a gym board while the picks' first read is out", () => {
    expect(isClimbsGymPicksPending(pending)).toBe(true);
  });

  it('lets go once the read answers, fails or is paused with no connection', () => {
    expect(isClimbsGymPicksPending({ ...pending, loaded: true })).toBe(false);
    expect(isClimbsGymPicksPending({ ...pending, reading: false })).toBe(false);
  });

  it('never holds on a board with no gym, a hidden shelf, or with the kill switch on', () => {
    expect(isClimbsGymPicksPending({ ...pending, gymUuid: null })).toBe(false);
    expect(isClimbsGymPicksPending({ ...pending, dismissed: true })).toBe(false);
    expect(isClimbsGymPicksPending({ ...pending, enabled: false })).toBe(false);
  });
});
