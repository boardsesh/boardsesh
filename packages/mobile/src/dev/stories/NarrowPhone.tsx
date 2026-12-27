import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/** The narrowest iPhone in use, 375 by 812 points, inside a wider one. For views that size themselves by layout. */
export function NarrowPhone({ children }: { children: ReactNode }) {
  return (
    <View style={styles.around}>
      <View style={styles.phone}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  around: { flex: 1, alignItems: 'center', backgroundColor: '#000' },
  phone: { width: 375, height: 812, overflow: 'hidden' },
});
