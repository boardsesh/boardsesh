import { afterEach, describe, expect, it } from 'vitest';
import type { Climb } from '@boardsesh/queue';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { toQueueClimbs } from '../../climb-types';
import { asSavedClimb, saveOfListedClimb } from '../saved-climb-view';

// Real climbs on real layouts: which board a climb fits is worked out, not stubbed.
const KILTER = STORY_BOARDS['kilter-homewall-7x10'];
const TENSION = STORY_BOARDS['tension-2-mirror'];
const kilterClimb: Climb = { ...toQueueClimbs(KILTER.climbs)[0], boardType: 'kilter' };
const tensionClimb: Climb = { ...toQueueClimbs(TENSION.climbs)[0], boardType: 'tension' };

function save(climb: Climb, angle: number | null, isMirror = false) {
  const entry: ClimbLaterSave = {
    boardType: climb.boardType ?? '',
    climbUuid: climb.uuid,
    angle,
    isMirror,
    savedAt: '2026-12-01T10:00:00.000Z',
  };
  climbLaterStore.replaceAll([entry], climbLaterStore.getWriteStamp());
  return entry;
}

afterEach(() => climbLaterStore.reset());

describe('asSavedClimb', () => {
  it("keeps the wall's angle for a climb that fits the climber's board", () => {
    const entry = save(kilterClimb, 25);
    expect(asSavedClimb(kilterClimb, KILTER.board)).toBe(kilterClimb);
    expect(saveOfListedClimb(kilterClimb)).toEqual(entry);
  });

  it('opens a climb of another board at the angle it was saved at, and says where its grade is from', () => {
    save(tensionClimb, 25);
    const graded = { ...tensionClimb, angle: 40, statsAngle: 40 };
    expect(asSavedClimb(graded, KILTER.board)).toMatchObject({ angle: 25, statsAngle: 40 });
    expect(asSavedClimb({ ...graded, statsAngle: undefined }, KILTER.board)).toMatchObject({ statsAngle: 40 });
    // Null is "no grade at any angle", which must not turn into one.
    expect(asSavedClimb({ ...graded, statsAngle: null }, KILTER.board).statsAngle).toBeNull();
  });

  it('goes by the newest save when a duplicate of the climb was saved too', () => {
    const own = { boardType: 'tension', climbUuid: tensionClimb.uuid, isMirror: false };
    climbLaterStore.replaceAll(
      [
        { ...own, angle: 25, savedAt: '2026-12-01T10:00:00.000Z' },
        {
          ...own,
          climbUuid: 'duplicate',
          canonicalUuid: own.climbUuid,
          angle: 50,
          savedAt: '2026-12-02T10:00:00.000Z',
        },
      ],
      climbLaterStore.getWriteStamp(),
    );
    expect(asSavedClimb(tensionClimb, null).angle).toBe(50);
  });

  it('uses the saved angle when no board is picked', () => {
    save(kilterClimb, 25);
    expect(asSavedClimb({ ...kilterClimb, angle: 40 }, null).angle).toBe(25);
  });

  it('starts mirrored only when it was saved mirrored, on a layout that mirrors', () => {
    save(tensionClimb, null, true);
    expect(asSavedClimb(tensionClimb, null)).toMatchObject({ mirrored: true, angle: tensionClimb.angle });
    save(tensionClimb, null, false);
    expect(asSavedClimb(tensionClimb, null)).toBe(tensionClimb);
    // The Homewall does not mirror, whatever a client stored.
    save(kilterClimb, null, true);
    expect(asSavedClimb(kilterClimb, KILTER.board).mirrored).toBeFalsy();
  });

  it('leaves a climb this phone holds no save of as it is', () => {
    expect(asSavedClimb(tensionClimb, KILTER.board)).toBe(tensionClimb);
  });
});
