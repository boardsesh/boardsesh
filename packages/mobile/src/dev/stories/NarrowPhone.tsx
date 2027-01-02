import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * The narrowest iPhone in use, 375 by 812 points, inside a wider one. For views that size themselves by layout.
 * `width` for narrower still: 320 is an iPhone with Display Zoom, and the smallest Androids.
 */
export function NarrowPhone({ width = 375, children }: { width?: number; children: ReactNode }) {
  return (
    <View style={styles.around}>
      <View style={[styles.phone, { width }]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  around: { flex: 1, alignItems: 'center', backgroundColor: '#000' },
  phone: { height: 812, overflow: 'hidden' },
});
