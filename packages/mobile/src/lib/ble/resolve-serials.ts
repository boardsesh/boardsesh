import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { parseSerialNumber } from '@boardsesh/ble-protocol';
import {
  GET_MY_BOARD_SERIAL_CONFIGS,
  type BoardSerialConfig,
  type GetMyBoardSerialConfigsQueryResponse,
} from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';
import { getAuthToken } from '../auth-store';
import { getHttpClient } from '../graphql/client';
import { useAuthToken } from '../graphql/use-auth-token';
import type { DiscoveredDevice } from './types';
import {
  advertisedBoardTypesBySerial,
  matchesAdvertisedType,
  type AdvertisedBoardTypes,
} from './advertised-board-type';
import { selectBleBoardCandidates } from './select-board-candidates';
import { fetchBoardsForObservedSerials } from './observed-board-matches';

export { advertisedBoardTypesBySerial } from './advertised-board-type';

export type ResolvedBoardEntry = { kind: 'saved'; board: UserBoard } | { kind: 'recorded'; config: BoardSerialConfig };

const MAX_SERIALS_PER_REQUEST = 20;
const ANSWER_FRESH_MS = 30_000;
const EMPTY_RESOLVED_BOARDS = new Map<string, ResolvedBoardEntry>();

export function serialsFromDiscoveredDevices(devices: ReadonlyArray<DiscoveredDevice>): string[] {
  const serials = new Set<string>();
  for (const device of devices) {
    const serial = parseSerialNumber(device.name);
    if (serial) {
      serials.add(serial);
    }
    if (serials.size >= MAX_SERIALS_PER_REQUEST) {
      break;
    }
  }
  return [...serials];
}

export async function resolveBleSerialNumbers(
  serialNumbers: string[],
  providedAuthToken?: string | null,
  advertisedTypes: AdvertisedBoardTypes = new Map(),
): Promise<Map<string, ResolvedBoardEntry>> {
  const uniqueSerialNumbers = [
    ...new Set(serialNumbers.filter((serialNumber) => serialNumber.trim().length > 0)),
  ].slice(0, MAX_SERIALS_PER_REQUEST);
  if (uniqueSerialNumbers.length === 0) {
    return new Map();
  }

  const client = getHttpClient();
  const authToken = providedAuthToken === undefined ? await getAuthToken() : providedAuthToken;
  const recordedRequest = authToken
    ? client
        .request<GetMyBoardSerialConfigsQueryResponse>(GET_MY_BOARD_SERIAL_CONFIGS, {
          serialNumbers: uniqueSerialNumbers,
        })
        .catch(() => ({ myBoardSerialConfigs: [] as BoardSerialConfig[] }))
    : Promise.resolve({ myBoardSerialConfigs: [] as BoardSerialConfig[] });

  const [savedBoards, recordedResult] = await Promise.all([
    fetchBoardsForObservedSerials(uniqueSerialNumbers, advertisedTypes).catch(() => [] as UserBoard[]),
    recordedRequest,
  ]);

  const resolvedBoards = new Map<string, ResolvedBoardEntry>();
  const selectedBoards = selectBleBoardCandidates(savedBoards, recordedResult.myBoardSerialConfigs, advertisedTypes);
  for (const board of selectedBoards) {
    if (!board.serialNumber) {
      continue;
    }
    resolvedBoards.set(board.serialNumber, { kind: 'saved', board });
  }
  for (const config of recordedResult.myBoardSerialConfigs) {
    if (resolvedBoards.has(config.serialNumber)) {
      continue;
    }
    if (!matchesAdvertisedType(config.serialNumber, config.boardName, advertisedTypes)) {
      continue;
    }
    resolvedBoards.set(config.serialNumber, { kind: 'recorded', config });
  }
  return resolvedBoards;
}

export function useResolvedBleDeviceBoards(devices: ReadonlyArray<DiscoveredDevice>): Map<string, ResolvedBoardEntry> {
  // The devices array gets a fresh identity on every material scan update
  // (new device, late-arriving name), most of which add no new serial. Key the
  // serials memo on their joined string so the array reference — and with it
  // the query key — only changes when the serial set actually does. (TanStack
  // hashes keys structurally, so this is render/memo hygiene rather than a
  // network-request fix.) '@' is a safe delimiter: parseSerialNumber matches
  // `/#([^@]+)/`, so a serial can never contain it.
  const serialNumbersKey = useMemo(() => serialsFromDiscoveredDevices(devices).join('@'), [devices]);
  const serialNumbers = useMemo(
    () => (serialNumbersKey.length > 0 ? serialNumbersKey.split('@') : []),
    [serialNumbersKey],
  );
  // Rebuilt whenever `devices` changes identity, which is cheap and keeps the
  // map in step with late-arriving device names. Only the sorted entries below
  // reach the query key, so this churn never refetches on its own.
  const advertisedTypes = useMemo(() => advertisedBoardTypesBySerial(devices), [devices]);
  // A serial's advertised type can arrive after the serial itself (the name
  // lands late), and it changes which board may claim that serial — so it has
  // to key the cache, not just the request. Sorted for a stable hash.
  const advertisedTypeEntries = useMemo(
    () => [...advertisedTypes].sort(([first], [second]) => first.localeCompare(second)),
    [advertisedTypes],
  );
  const authTokenQuery = useAuthToken();
  const authToken = authTokenQuery.data;
  // This hook outlives a picker, so an answer from an earlier scan has to be told
  // apart. Taken in the render that first hears a box, before the query reads it.
  const nothingHeard = serialNumbers.length === 0;
  const scanStartedAt = useMemo(() => (nothingHeard ? Infinity : Date.now()), [nothingHeard]);
  const { data } = useQuery({
    queryKey: ['bleDeviceSerials', authToken ?? null, serialNumbers, advertisedTypeEntries] as const,
    queryFn: () => resolveBleSerialNumbers(serialNumbers, authToken ?? null, advertisedTypes),
    enabled: serialNumbers.length > 0 && authToken !== undefined,
    staleTime: ANSWER_FRESH_MS,
    // Every serial heard starts a new query. Without this, one more box in range
    // took every name off the picker and regrouped its rows until the reply (#9475).
    placeholderData: (previous, previousQuery) => {
      if (!previousQuery) {
        return undefined;
      }
      const [, previousToken, previousSerials, previousTypeEntries] = previousQuery.queryKey;
      const previousTypes = new Map(previousTypeEntries);
      // A tap trusts a named board without asking again, so an answer older than
      // this scan counts only while it is fresh enough to be served as it is.
      // Same account only, and only while each box still says it is the type it
      // was looked up as: serials repeat across board types.
      const stillHolds =
        previousQuery.state.dataUpdatedAt >= scanStartedAt - ANSWER_FRESH_MS &&
        previousToken === (authToken ?? null) &&
        previousSerials.every(
          (serial) => serialNumbers.includes(serial) && previousTypes.get(serial) === advertisedTypes.get(serial),
        );
      return stillHolds ? previous : undefined;
    },
  });
  return data ?? EMPTY_RESOLVED_BOARDS;
}
