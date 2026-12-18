import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AccessoryBarSurface } from '../queue-control/AccessoryBarSurface';
import { MiniPlayerAccessoryBody } from '../queue-control/MiniPlayerAccessoryBody';
import { useBoardConnectionState } from '../ble/use-board-connection-state';
import { glassSize, MATERIAL_MINI_PLAYER_CARD_HEIGHT } from '../../theme/layout';
import { borderRadius, spacing } from '../../theme/tokens';

/**
 * Classic iPhones float the regular iOS row in a frosted capsule. The optional
 * leading button returns to a live session and has its own space outside the row.
 * The Material MiniPlayer: a rounded card floating above the JS tab bar, the way
 * Spotify and YouTube Music float theirs, holding the same row iOS draws in its
 * tab-bar accessory (`MiniPlayerAccessoryBody`): the climb, the climber's
 * MiniPlayer buttons, Board light and Log.
 *
 * The card owns only the surface: the M3 `surfaceContainer` tone at level-2
 * elevation, stepping to the violet tonal wash and level 3 while this phone
 * drives the wall, as the active tab pill does. `PersistentQueueBar` positions
 * it (8dp from each edge, straight on the measured tab bar) and decides when it
 * shows. It is never collapsed, so the row always gets the `regular` placement.
 */
export function FloatingMiniPlayerCard({
  host = 'materialCard',
  children,
}: {
  host?: 'materialCard' | 'classicAccessory';
  children?: ReactNode;
}) {
  const classic = host === 'classicAccessory';
  const { inAppBoardConnection } = useBoardConnectionState();
  return (
    <AccessoryBarSurface
      testID="persistent-mini-player"
      height={classic ? glassSize.hero : MATERIAL_MINI_PLAYER_CARD_HEIGHT}
      borderRadius={classic ? undefined : borderRadius.lg}
      emphasis={inAppBoardConnection === 'connectedByMe' ? 'connected' : 'none'}
      style={styles.card}
    >
      {children ? (
        <View style={styles.withSession}>
          {children}
          <View style={styles.card}>
            <MiniPlayerAccessoryBody placement="regular" host={host} />
          </View>
        </View>
      ) : (
        <MiniPlayerAccessoryBody placement="regular" host={host} />
      )}
    </AccessoryBarSurface>
  );
}

const styles = StyleSheet.create({
  withSession: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingStart: spacing[2],
  },
  card: {
    flex: 1,
  },
});
