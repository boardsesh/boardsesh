import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFeatureFlag } from '../../providers/feature-flag-context';
import { reportHandledError } from '../error-reporting';
import { gymBeaconsAccessQueryKey, gymBeaconsQueryKey } from '../graphql/query-keys';
import {
  addGymBeacon,
  canManageGymBeacons,
  gymBeacons,
  moveGymBeacon,
  removeGymBeacon,
  type AddGymBeaconInput,
  type GymBeacon,
} from './gym-beacon-requests';
import { gymBeaconTrouble } from './gym-beacon-trouble';

/** `gym-beacons` on this phone. Unresolved is off: then nothing is shown or asked. */
export const useGymBeaconsEnabled = (): boolean => useFeatureFlag('gym-beacons') === true;

/** Whether the gym page leads to the gym's devices. False as well while the answer is out, and when it fails. */
export function useCanManageGymBeacons(
  gymUuid: string,
  { viewerId, canEdit }: { viewerId: string | null; canEdit: boolean },
): boolean {
  const isEnabled = useGymBeaconsEnabled() && canEdit && viewerId !== null;
  const { data } = useQuery({
    queryKey: gymBeaconsAccessQueryKey(gymUuid, viewerId),
    queryFn: () => canManageGymBeacons(gymUuid),
    enabled: isEnabled,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  return isEnabled && data === true;
}

/** The gym's devices, with whether this person may change them: the list alone is empty for both. */
export const useGymBeacons = (gymUuid: string, { viewerId }: { viewerId: string | null }) =>
  useQuery({
    queryKey: gymBeaconsQueryKey(gymUuid, viewerId),
    queryFn: async () => {
      const [canManage, beacons] = await Promise.all([canManageGymBeacons(gymUuid), gymBeacons(gymUuid)]);
      return { canManage, beacons };
    },
    enabled: viewerId !== null && gymUuid !== '',
  });

export type GymBeaconChange =
  | { do: 'add'; input: AddGymBeaconInput }
  | { do: 'move'; uuid: string; boardUuid: string | null }
  | { do: 'remove'; uuid: string };

async function send(change: GymBeaconChange): Promise<GymBeacon | null> {
  switch (change.do) {
    case 'add':
      return addGymBeacon(change.input);
    case 'move':
      return moveGymBeacon(change.uuid, change.boardUuid);
    case 'remove':
      // Gone already is as good.
      await removeGymBeacon(change.uuid);
      return null;
  }
}

/** Every change to the gym's devices. The list is read again after each one, also after a failure: it may be saved. */
export function useChangeGymBeacons(gymUuid: string, { viewerId }: { viewerId: string | null }) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onError: (error) => {
      const trouble = gymBeaconTrouble(error);
      if (trouble === 'failed' || trouble === 'refused') {
        reportHandledError(error, { tags: { source: 'gym-beacons', op: 'change' } });
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: gymBeaconsQueryKey(gymUuid, viewerId), exact: true }),
  });
}
