import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import { beaconKey } from '../../lib/gym-beacons/heard-devices';
import type { ListeningBlock, ListeningStatus } from '../../lib/gym-beacons/use-device-listening';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { CompFootnote, CompFormScroll } from '../comp-setup/CompFormParts';
import { EmptyState } from '../EmptyState';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList } from '../InsetGroupedList';
import { useTroubleWords, type BeaconChangeTrouble } from './beacon-words';
import { GymBeaconRow, type BeaconCheck } from './GymBeaconRow';
import { ListeningBlockNotice } from './ListeningBlockNotice';

const BLOCKS: ReadonlySet<ListeningStatus> = new Set<ListeningBlock>(['blocked', 'denied', 'off', 'busy']);
export const isListeningBlock = (status: ListeningStatus): status is ListeningBlock => BLOCKS.has(status);

export type GymBeaconsViewProps = {
  beacons: readonly GymBeacon[];
  /** The check: `idle` until it is asked for. */
  status: ListeningStatus;
  /** `beaconKey` of everything this phone heard in it. */
  heardKeys: ReadonlySet<string>;
  trouble: BeaconChangeTrouble | null;
  /** One change at a time. */
  isSaving: boolean;
  onCheck: () => void;
  onMove: (beacon: GymBeacon) => void;
  onRemove: (beacon: GymBeacon) => void | Promise<void>;
};

function checkOf(beacon: GymBeacon, status: ListeningStatus, heardKeys: ReadonlySet<string>): BeaconCheck {
  if (heardKeys.has(beaconKey(beacon.kind === 'NAME' ? 'name' : 'eddystone', beacon.identity))) {
    return 'heard';
  }
  return status === 'over' ? 'notHeard' : null;
}

/** A gym's beacons and devices, for its staff. Adding one is in the bar. A gym has 20 at most, so they are all drawn. */
export function GymBeaconsView({
  beacons,
  status,
  heardKeys,
  trouble,
  isSaving,
  onCheck,
  onMove,
  onRemove,
}: GymBeaconsViewProps) {
  const { t } = useTranslation('boards');
  const troubleWords = useTroubleWords();
  const error = (
    <InlineSheetError message={trouble && troubleWords[trouble]} visible={trouble !== null} scope="gym-beacons" />
  );
  if (beacons.length === 0) {
    return (
      <>
        {error}
        <EmptyState
          size="screen"
          icon="bluetooth"
          title={t('mobile.gymBeacons.empty.title')}
          body={t('mobile.gymBeacons.empty.body')}
        />
      </>
    );
  }
  return (
    <CompFormScroll testID="gym-beacons">
      {error}
      <PostHogMaskView>
        <InsetGroupedList>
          {beacons.map((beacon) => (
            <GymBeaconRow
              key={beacon.uuid}
              beacon={beacon}
              check={checkOf(beacon, status, heardKeys)}
              isSaving={isSaving}
              onMove={onMove}
              onRemove={onRemove}
            />
          ))}
        </InsetGroupedList>
      </PostHogMaskView>
      {beacons.some(({ needsSecondSign }) => needsSecondSign) ? (
        <CompFootnote>{t('mobile.gymBeacons.notAloneNote')}</CompFootnote>
      ) : null}
      {isListeningBlock(status) ? (
        <ListeningBlockNotice block={status} onRetry={onCheck} />
      ) : (
        <View style={styles.check}>
          {status === 'listening' ? (
            <ActivityIndicator accessibilityLabel={t('mobile.gymBeacons.listen.listening')} />
          ) : (
            <Button title={t('mobile.gymBeacons.check.start')} variant="tonal" size="medium" onPress={onCheck} />
          )}
          <CompFootnote>{t('mobile.gymBeacons.check.hint')}</CompFootnote>
        </View>
      )}
    </CompFormScroll>
  );
}

const styles = StyleSheet.create({ check: { alignItems: 'center', gap: spacing[2] } });
