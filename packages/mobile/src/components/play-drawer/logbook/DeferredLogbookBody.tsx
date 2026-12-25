import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDeferredAfterInteractions } from '../../../hooks/use-deferred-after-interactions';

type DeferredLogbookBodyProps = {
  climbUuid: string;
  /** The climber reached the sections, and the thread is idle. */
  sectionsReady: boolean;
  /**
   * The card is the first section, so its top shows on the player's first
   * screen. It then fills in once the thread is idle, without waiting for a
   * scroll: an empty card there says nothing, and the note gap is the point.
   */
  peeksOntoFirstScreen: boolean;
  children: ReactNode;
};

/**
 * The Logbook card's body, held back until the climb has settled. A component of
 * its own so a swipe re-renders this and not every section below the board.
 */
export function DeferredLogbookBody({
  climbUuid,
  sectionsReady,
  peeksOntoFirstScreen,
  children,
}: DeferredLogbookBodyProps) {
  const peekReady = useDeferredAfterInteractions(peeksOntoFirstScreen, climbUuid);
  return sectionsReady || peekReady ? children : <View testID="logbook-placeholder" style={styles.placeholder} />;
}

const styles = StyleSheet.create({
  // Holds the open card's place until its body mounts: one log with the gap
  // under it, so the sections below move little when the body arrives.
  placeholder: {
    minHeight: 96,
  },
});
