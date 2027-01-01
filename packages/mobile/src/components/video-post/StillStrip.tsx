import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { useClimbName } from '../attempts/use-climb-name';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';

type StillStripProps = {
  sends: readonly { id: string; name: string; still: ReactNode }[];
  isTicked: (id: string) => boolean;
  canToggle: (id: string) => boolean;
  onToggle: (id: string) => void;
};

/** Which sends the answer is for. The tick is under the still: nothing goes over a video. */
export function StillStrip({ sends, isTicked, canToggle, onToggle }: StillStripProps) {
  const nameOf = useClimbName();
  const { systemColors, brandColors } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.stills}
      testID="details-strip"
    >
      {sends.map(({ id, name, still }) => {
        const isIn = isTicked(id);
        const isLocked = !canToggle(id);
        return (
          <View key={id} style={styles.send}>
            <View style={[styles.still, isIn ? null : styles.isOut]}>{still}</View>
            <View
              style={[
                styles.tick,
                isIn
                  ? { backgroundColor: isLocked ? systemColors.fill : brandColors.primaryFill }
                  : { borderWidth: 1.5, borderColor: systemColors.secondaryLabel },
              ]}
            >
              {isIn ? (
                <Icon name="check.small" size={13} color={isLocked ? systemColors.label : brandColors.onPrimary} />
              ) : null}
            </View>
            {/* Beside what it ticks, not around it: a disabled surface dims, and the last one has to look ticked. */}
            <PressableSurface
              onPress={() => onToggle(id)}
              disabled={isLocked}
              feedback="none"
              rippleColor="transparent"
              accessibilityRole="togglebutton"
              accessibilityLabel={nameOf(name)}
              accessibilityState={{ checked: isIn }}
              style={StyleSheet.absoluteFill}
            />
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // As tall as its stills: a sheet with a long list would squeeze it.
  strip: { flexGrow: 0, flexShrink: 0 },
  stills: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[1], gap: spacing[3] },
  send: { alignItems: 'center', gap: spacing[2] },
  still: { width: 60, height: 76, borderRadius: borderRadius.md, overflow: 'hidden' },
  isOut: { opacity: 0.4 },
  tick: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
