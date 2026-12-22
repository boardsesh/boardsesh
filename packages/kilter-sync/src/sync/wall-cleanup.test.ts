import { describe, expect, it } from 'vitest';
import { planWallCleanup } from './wall-cleanup';

function wall(index: number, gymUuid = 'gym') {
  return { sourceKey: `kilter:${gymUuid}:${index}`, gymUuid, wallUuid: String(index), productLayoutUuid: '7' };
}

const mapped = Array.from({ length: 20 }, (_, index) => wall(index));
const missing = wall(21);
const previous = [...mapped, missing];
function snapshot(): Parameters<typeof planWallCleanup>[2] {
  return {
    locationSnapshot: { removedGymUuids: [], removedWallUuids: [] },
    productLayouts: [{ productLayoutUuid: '7', isListed: true }],
    gyms: [{ gymUuid: 'gym', isListed: true }],
    walls: mapped.map(({ gymUuid, wallUuid }) => ({ gymUuid, wallUuid, id: wallUuid, isListed: true })),
  };
}

describe('Kilter withdrawal evidence', () => {
  it('requires verified subscriptions and a mapped sibling before inferring a withdrawal', () => {
    const ref = snapshot();
    expect(planWallCleanup(previous, mapped, ref).candidates).toEqual([missing.sourceKey]);
    const only = wall(21, 'only');
    ref.gyms.push({ gymUuid: 'only', isListed: true });
    expect(planWallCleanup([...mapped, only], mapped, ref).candidates).toEqual([]);
    expect(planWallCleanup(previous, mapped, { ...ref, locationSnapshot: undefined }).candidates).toEqual([]);
  });

  it('keeps a wall with an absent gym unless the feed explicitly withdrew the gym', () => {
    const ref = snapshot();
    const orphan = wall(21, 'orphan');
    ref.walls.push({ ...orphan, id: orphan.wallUuid, isListed: true });
    const prior = [...mapped, orphan];
    expect(planWallCleanup(prior, mapped, ref).candidates).toEqual([]);
    ref.locationSnapshot = { removedGymUuids: ['orphan'], removedWallUuids: [] };
    expect(planWallCleanup(prior, mapped, ref).candidates).toEqual([orphan.sourceKey]);
  });

  it('keeps a present wall that failed mapping and accepts an explicit unlisting', () => {
    const ref = snapshot();
    ref.walls.push({ ...missing, id: missing.wallUuid, isListed: true });
    expect(planWallCleanup(previous, mapped, ref).candidates).toEqual([]);
    ref.walls[ref.walls.length - 1].isListed = false;
    expect(planWallCleanup(previous, mapped, ref).candidates).toEqual([missing.sourceKey]);
  });

  it('withholds cleanup for equal counts with different identities or missing layouts', () => {
    const replacements = [...mapped.slice(2), wall(101), wall(102), wall(103)];
    expect(planWallCleanup(previous, replacements, snapshot()).skipped).toMatch(/95%/);
    expect(planWallCleanup(previous, mapped, { ...snapshot(), productLayouts: [] }).skipped).toMatch(/layout/);
    expect(planWallCleanup(previous, [], snapshot()).candidates).toEqual([]);
  });
});
