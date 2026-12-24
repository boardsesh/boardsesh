import type { KilterCatalogClimb } from '../../api/kilter-rest';
import type { KilterReferencePull } from '../reference-pull';

export function catalogClimb(overrides: Partial<KilterCatalogClimb> = {}): KilterCatalogClimb {
  return {
    climbUuid: 'MISTAGGED',
    climbConcat: 'h4000p12',
    name: 'Put em up',
    description: '',
    edgeLeft: 0,
    edgeRight: 0,
    edgeBottom: 0,
    edgeTop: 0,
    frameCount: 1,
    framesPace: 0,
    userUuid: '26394',
    username: 'DynoClimb',
    productName: 'Kilter Board Original',
    productLayoutUuid: '27',
    allowMatch: true,
    isDraft: false,
    isListed: true,
    isDeleted: false,
    accumulatedHoldSetValue: 3,
    origin: 'NATIVE',
    createdAt: '2026-09-10T00:00:00Z',
    updatedAt: '2026-09-10T00:00:00Z',
    ...overrides,
  };
}

export function referencePull(): KilterReferencePull {
  const layout = (productLayoutUuid: string, productName: string) => ({
    productLayoutUuid,
    productName,
    isListed: true,
    edgeLeft: 0,
    edgeRight: 0,
    edgeBottom: 0,
    edgeTop: 0,
  });
  return {
    products: [],
    productLayouts: [layout('27', 'Kilter Board Original'), layout('17', 'Kilter Board Homewall')],
    holds: [],
    difficultyGrades: [],
    gyms: [],
    walls: [],
  };
}
