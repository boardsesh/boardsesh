import { useCallback, useEffect, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { ButtonSurfaceProvider } from '../Button.surface';

/**
 * The trailing item of a list's native glass header: ≡, the list's own actions
 * and Play. It says how wide the last two are together, and 0 once they are
 * gone, so `PlaylistCollapsedHeaderBar` can keep the name clear of them. Measured
 * and not counted, because the actions are whatever the screen hands over. ≡ is
 * left out: it comes and goes as the list scrolls, and has one known size.
 */
export function PlaylistHeaderButtons({
  filterButton,
  onWidthChange,
  children,
}: {
  filterButton: ReactNode;
  onWidthChange: (width: number) => void;
  children: ReactNode;
}) {
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => onWidthChange(event.nativeEvent.layout.width),
    [onWidthChange],
  );
  useEffect(() => () => onWidthChange(0), [onWidthChange]);
  return (
    <ButtonSurfaceProvider surface="glass">
      {filterButton}
      <View onLayout={handleLayout} style={styles.row}>
        {children}
      </View>
    </ButtonSurfaceProvider>
  );
}

const styles = StyleSheet.create({
  // As the native header lays out the item these sit in.
  row: { flexDirection: 'row', alignItems: 'center' },
});
