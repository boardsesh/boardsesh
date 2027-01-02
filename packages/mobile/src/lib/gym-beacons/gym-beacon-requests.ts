// The requests about a gym's beacons and devices, for its staff. What the server does is in docs/product/gym-beacons.md.

import {
  ADD_GYM_BEACON,
  GET_CAN_MANAGE_GYM_BEACONS,
  GET_GYM_BEACONS,
  MOVE_GYM_BEACON,
  REMOVE_GYM_BEACON,
  type AddGymBeaconInput,
  type GymBeacon,
} from '@boardsesh/graphql/operations/gym-beacons';
import { getHttpClient } from '../graphql/client';

export type { AddGymBeaconInput, GymBeacon };

/** Whether they can register devices here. Nothing else is in the request, so a server without beacons only fails this. */
export async function canManageGymBeacons(gymUuid: string): Promise<boolean> {
  const { gym } = await getHttpClient().request<{ gym: { viewerCanManageGymBeacons: boolean } | null }>(
    GET_CAN_MANAGE_GYM_BEACONS,
    { gymUuid },
  );
  return gym?.viewerCanManageGymBeacons ?? false;
}

export async function gymBeacons(gymUuid: string): Promise<GymBeacon[]> {
  const answer = await getHttpClient().request<{ gymBeacons: GymBeacon[] }>(GET_GYM_BEACONS, { gymUuid });
  return answer.gymBeacons;
}

export async function addGymBeacon(input: AddGymBeaconInput): Promise<GymBeacon> {
  const answer = await getHttpClient().request<{ addGymBeacon: GymBeacon }>(ADD_GYM_BEACON, { input });
  return answer.addGymBeacon;
}

/** `boardUuid` is null for reception. */
export async function moveGymBeacon(uuid: string, boardUuid: string | null): Promise<GymBeacon> {
  const answer = await getHttpClient().request<{ moveGymBeacon: GymBeacon }>(MOVE_GYM_BEACON, { uuid, boardUuid });
  return answer.moveGymBeacon;
}

/** False when it was gone already. */
export async function removeGymBeacon(uuid: string): Promise<boolean> {
  const answer = await getHttpClient().request<{ removeGymBeacon: boolean }>(REMOVE_GYM_BEACON, { uuid });
  return answer.removeGymBeacon;
}
