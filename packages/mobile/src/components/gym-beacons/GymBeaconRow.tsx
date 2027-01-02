import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import type { AppMenuAction } from '../AppMenu.types';
import { ArtRow } from '../ArtRow';
import { BOARD_MENU_BUTTON_SIZE } from '../board-discovery/board-menu-metrics';
import { Icon } from '../Icon';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { deviceIcon, useDeviceTitle } from './beacon-words';

/** What the last check said about a device. Null before one, and while it is still listening for it. */
export type BeaconCheck = 'heard' | 'notHeard' | null;

/** One device the gym registered: what it is, where it stands, and a ⋯ to move or remove it. */
export const GymBeaconRow = memo(function GymBeaconRow({
  beacon,
  check,
  isSaving,
  onMove,
  onRemove,
}: {
  beacon: GymBeacon;
  check: BeaconCheck;
  isSaving: boolean;
  onMove: (beacon: GymBeacon) => void;
  onRemove: (beacon: GymBeacon) => void | Promise<void>;
}) {
  const { t } = useTranslation('boards');
  const { systemColors, brandColors } = useTheme();
  const title = useDeviceTitle()(beacon);
  const icon = deviceIcon(title);
  const art = useMemo(
    () => <Icon name={icon} size={22} color={systemColors.secondaryLabel} />,
    [icon, systemColors.secondaryLabel],
  );
  const lostItsBoard = beacon.place === 'BOARD' && !beacon.board;
  const place = beacon.board
    ? t('mobile.gymBeacons.nextTo', { board: beacon.board.name })
    : t('mobile.gymBeacons.atReception');
  const menu: AppMenuAction[] = [
    { label: t('mobile.gymBeacons.move'), systemIcon: 'arrow.left.arrow.right', disabled: isSaving },
    {
      label: t('mobile.gymBeacons.remove'),
      systemIcon: 'minus.circle',
      destructive: true,
      dividerBefore: true,
      disabled: isSaving,
    },
  ];
  return (
    <ArtRow
      art={art}
      artSize="regular"
      title={title}
      titleVariant="body"
      subtitle={
        <View style={styles.lines}>
          {lostItsBoard ? (
            <Text variant="subheadline" color={brandColors.warning}>
              {t('mobile.gymBeacons.boardGone')}
            </Text>
          ) : (
            <Text variant="subheadline" tone="secondary">
              {place}
            </Text>
          )}
          {beacon.needsSecondSign ? (
            <Text variant="footnote" tone="secondary">
              {t('mobile.gymBeacons.notAlone')}
            </Text>
          ) : null}
        </View>
      }
      status={
        check === null ? undefined : (
          <StatusPill
            label={check === 'heard' ? t('mobile.gymBeacons.check.heard') : t('mobile.gymBeacons.check.notHeard')}
            tone={check === 'heard' ? 'positive' : 'warning'}
          />
        )
      }
      accessory={
        <View style={styles.menu}>
          <AppMenu
            iconName="more"
            iconAppearance="plain"
            anchorSize={BOARD_MENU_BUTTON_SIZE}
            accessibilityLabel={t('mobile.gymBeacons.options', { device: title })}
            actions={menu}
            onSelectIndex={(index) => void (index === 0 ? onMove(beacon) : onRemove(beacon))}
          />
        </View>
      }
      testID={`gym-beacon-${beacon.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  lines: { gap: 2 },
  menu: { flexDirection: 'row', alignItems: 'center', marginEnd: -spacing[3] },
});
