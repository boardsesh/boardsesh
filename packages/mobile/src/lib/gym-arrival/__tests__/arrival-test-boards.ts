import type { UserBoard } from '@boardsesh/shared-schema';
import type { QuickstartRow } from '../../../components/board-discovery/quickstart-scan-rows';

/** Two gyms 1.5 km apart, and a duplicate listing of the first, 90 m from it. */
export const GYM_A = { gymUuid: 'gym-a', gymName: 'Alpha', latitude: 51.5, longitude: -0.1 };
export const GYM_A_DUPLICATE = { gymUuid: 'gym-a2', gymName: 'Alpha Climbing', latitude: 51.5008, longitude: -0.1 };
export const GYM_B = { gymUuid: 'gym-b', gymName: 'Bravo', latitude: 51.5135, longitude: -0.1 };
export const NO_GYM = { gymUuid: null, gymName: null, latitude: null, longitude: null };

type Place = { gymUuid: string | null; gymName: string | null; latitude: number | null; longitude: number | null };

export function testBoard(uuid: string, place: Place, overrides: Partial<UserBoard> = {}): UserBoard {
  return {
    uuid,
    slug: uuid,
    name: `Board ${uuid}`,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    serialNumber: null,
    ...place,
    ...overrides,
  } as UserBoard;
}

/** What a cold start reads back: the setup, with no name, gym or position. */
export function trimmed(board: UserBoard): UserBoard {
  return {
    ...board,
    name: '',
    slug: '',
    gymUuid: undefined,
    gymName: undefined,
    latitude: undefined,
    longitude: undefined,
  };
}

export function heardBoard(board: UserBoard, recognizedBy: 'serial' | 'device_id' = 'serial'): QuickstartRow {
  return { kind: 'board', key: `board:${board.uuid}`, board, rssi: -60, recognizedBy };
}

export const heardMoonBoard: QuickstartRow = {
  kind: 'moonboard',
  key: 'moonboard:moonboard',
  boardType: 'moonboard',
  rssi: -55,
  deviceId: 'moon-box',
};
