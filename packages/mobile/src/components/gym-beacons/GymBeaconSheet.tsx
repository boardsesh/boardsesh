import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getRandomBytes } from 'expo-crypto';
import { PostHogMaskView } from 'posthog-react-native';
import { createBoardseshBeaconUid } from '@boardsesh/gym-beacons';
import { androidHidesBeacons } from '../../lib/gym-beacons/android-hides-beacons';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import type { HeardDevice } from '../../lib/gym-beacons/heard-devices';
import { useDeviceListening } from '../../lib/gym-beacons/use-device-listening';
import type { GymBeaconChange } from '../../lib/gym-beacons/use-gym-beacons';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import { InlineSheetError } from '../InlineSheetError';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { useDeviceTitle, useTroubleWords, type BeaconChangeTrouble } from './beacon-words';
import { BeaconListenStep } from './BeaconListenStep';
import { BeaconNewIdStep } from './BeaconNewIdStep';
import { BeaconPlaceStep, RECEPTION, type BeaconPlace } from './BeaconPlaceStep';
import { useHeardOrder } from './use-heard-order';

/** What the sheet is open for. */
export type GymBeaconTarget = { kind: 'add' } | { kind: 'move'; beacon: GymBeacon };

type GymBeaconSheetProps = {
  target: GymBeaconTarget;
  gymUuid: string;
  boards: readonly DiscoveryBoardItem[];
  registered: ReadonlySet<string>;
  isSaving: boolean;
  trouble: BeaconChangeTrouble | null;
  onSave: (change: GymBeaconChange) => void;
  onClose: () => void;
};

const placeOf = (beacon: GymBeacon): BeaconPlace | null =>
  beacon.place === 'RECEPTION' ? RECEPTION : (beacon.board?.uuid ?? null);

/**
 * Adds a device in two steps, pick it and say where it stands, or moves one, which is the second step alone. Mounted
 * only while it is open, so each opening starts over and listens again.
 */
export function GymBeaconSheet({
  target,
  gymUuid,
  boards,
  registered,
  isSaving,
  trouble,
  onSave,
  onClose,
}: GymBeaconSheetProps) {
  const { t } = useTranslation('boards');
  const deviceTitle = useDeviceTitle();
  const troubleWords = useTroubleWords();
  const moved = target.kind === 'move' ? target.beacon : null;
  const [picked, setPicked] = useState<HeardDevice | null>(null);
  const [place, setPlace] = useState<BeaconPlace | null>(moved && placeOf(moved));
  const [isShowingId, setIsShowingId] = useState(false);
  // One for as long as the sheet is open: staff leave for the beacon maker's app and come back.
  const [newUid] = useState(() => createBoardseshBeaconUid(getRandomBytes));
  const hidesBeacons = useMemo(androidHidesBeacons, []);

  const { status, heard, listen, stop } = useDeviceListening();
  const devices = useHeardOrder(heard);
  const isAdding = target.kind === 'add';
  useEffect(() => {
    if (isAdding) {
      listen();
    }
  }, [isAdding, listen]);

  const pick = useCallback(
    (device: HeardDevice) => {
      stop();
      setPlace(null);
      setPicked(device);
    },
    [stop],
  );
  const showId = useCallback(() => {
    stop();
    setIsShowingId(true);
  }, [stop]);
  const backToListening = () => {
    setPicked(null);
    setIsShowingId(false);
    listen();
  };

  const save = () => {
    if (place === null) {
      return;
    }
    const boardUuid = place === RECEPTION ? null : place;
    if (moved) {
      onSave({ do: 'move', uuid: moved.uuid, boardUuid });
    } else if (picked) {
      onSave({
        do: 'add',
        input: {
          gymUuid,
          boardUuid,
          kind: picked.kind === 'name' ? 'NAME' : 'EDDYSTONE',
          identity: picked.identity,
          deviceName: picked.deviceName,
        },
      });
    }
  };

  const resolveStep = () => {
    const placed = moved ?? picked;
    if (placed) {
      const isUnchanged = moved !== null && place === placeOf(moved);
      return {
        header: (
          <PostHogMaskView>
            <SheetTopBar
              title={deviceTitle(placed)}
              leading={{
                kind: moved ? 'cancel' : 'back',
                onPress: moved ? onClose : backToListening,
                disabled: isSaving,
              }}
              trailing={{
                label: moved ? t('mobile.gymBeacons.place.save') : t('mobile.gymBeacons.place.add'),
                kind: 'confirm',
                prominent: true,
                onPress: save,
                disabled: place === null || isUnchanged,
                loading: isSaving,
              }}
            />
          </PostHogMaskView>
        ),
        body: (
          <BeaconPlaceStep
            boards={boards}
            chosen={place}
            onChoose={setPlace}
            isCommon={moved ? moved.needsSecondSign : (picked?.isCommon ?? false)}
            header={
              <InlineSheetError
                message={trouble && troubleWords[trouble]}
                visible={trouble !== null}
                scope="gym-beacon-sheet"
              />
            }
          />
        ),
      };
    }
    if (isShowingId) {
      return {
        header: (
          <SheetTopBar
            title={t('mobile.gymBeacons.newId.title')}
            leading={{ kind: 'back', onPress: backToListening }}
          />
        ),
        body: <BeaconNewIdStep uid={newUid} />,
      };
    }
    return {
      header: (
        <SheetTopBar title={t('mobile.gymBeacons.listen.title')} leading={{ kind: 'cancel', onPress: onClose }} />
      ),
      body: (
        <BeaconListenStep
          status={status}
          devices={devices}
          registered={registered}
          hidesBeacons={hidesBeacons}
          onPick={pick}
          onNewBeacon={showId}
          onListen={listen}
        />
      ),
    };
  };
  const { header, body } = resolveStep();

  return (
    <ModalSheet
      surfaceSize="list"
      visible
      onClose={onClose}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable={false}
      bodyClearsBottomInset
      header={header}
    >
      {body}
    </ModalSheet>
  );
}
