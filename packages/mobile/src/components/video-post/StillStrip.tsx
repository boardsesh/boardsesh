import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { memo, useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { useClimbName } from '../attempts/use-climb-name';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';

const STILL = { width: 60, height: 76 };
const TICK = 22;

type Ticked = { id: string; name: string; still: ReactNode; isIn: boolean; isLocked: boolean };
const keyOf = ({ id }: Ticked) => id;

const StillToTick = memo(function StillToTick({
  id,
  name,
  still,
  isIn,
  isLocked,
  onToggle,
}: Ticked & { onToggle: (id: string) => void }) {
  const nameOf = useClimbName();
  const { systemColors, brandColors } = useTheme();
  return (
    <View style={styles.send}>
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
});

type StillStripProps = {
  sends: readonly Pick<Ticked, 'id' | 'name' | 'still'>[];
  isTicked: (id: string) => boolean;
  canToggle: (id: string) => boolean;
  onToggle: (id: string) => void;
};

/** Which sends the answer is for. The tick is under the still: nothing goes over a video. */
export function StillStrip({ sends, isTicked, canToggle, onToggle }: StillStripProps) {
  // The same function every time, so a tick draws only the still that it is about.
  const latest = useRef(onToggle);
  useLayoutEffect(() => {
    latest.current = onToggle;
  });
  const toggle = useCallback((id: string) => latest.current(id), []);
  const renderItem = useCallback(
    ({ item: { id, name, still, isIn, isLocked } }: ListRenderItemInfo<Ticked>) => (
      <StillToTick id={id} name={name} still={still} isIn={isIn} isLocked={isLocked} onToggle={toggle} />
    ),
    [toggle],
  );
  const stills = sends.map(({ id, name, still }): Ticked => ({
    id,
    name,
    still,
    isIn: isTicked(id),
    isLocked: !canToggle(id),
  }));
  return (
    <View style={styles.strip} testID="details-strip">
      <FlashList
        horizontal
        data={stills}
        renderItem={renderItem}
        keyExtractor={keyOf}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.stills}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall as its stills: a list takes its height from what it is in.
  strip: { height: spacing[2] + STILL.height + spacing[2] + TICK + spacing[1] },
  // The gap after the last one is the rest of the margin.
  stills: { paddingLeft: spacing[4], paddingRight: spacing[1], paddingTop: spacing[2] },
  send: { width: STILL.width, alignItems: 'center', gap: spacing[2], marginRight: spacing[3] },
  still: { ...STILL, borderRadius: borderRadius.md, overflow: 'hidden' },
  isOut: { opacity: 0.4 },
  tick: { width: TICK, height: TICK, borderRadius: TICK / 2, alignItems: 'center', justifyContent: 'center' },
});
