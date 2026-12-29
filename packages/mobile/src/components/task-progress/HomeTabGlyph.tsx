import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { HomeTabIndicator } from '@boardsesh/long-tasks';
import { useTheme } from '../../providers/theme-provider';
import { Icon } from '../Icon';
import { ProgressRing } from './ProgressRing';

const RING = 28;
/** The house inside the ring. */
export const HOME_TAB_INNER_SIZE = 16;

export type HomeTabGlyphProps = {
  indicator: HomeTabIndicator;
  /** Draws the bar's own house at a size. */
  renderIcon: (size: number) => ReactNode;
  size: number;
};

/** The Home icon of a bar we draw ourselves: a live ring round the house, or the house with a "!". */
export const HomeTabGlyph = memo(function HomeTabGlyph({ indicator, renderIcon, size }: HomeTabGlyphProps) {
  const { brandColors } = useTheme();
  if (indicator.kind === 'none') {
    return renderIcon(size);
  }
  if (indicator.kind === 'attention') {
    return (
      <View>
        {renderIcon(size)}
        <View style={styles.mark}>
          <Icon name="error" size={13} color={brandColors.error} maxFontSizeMultiplier={1} />
        </View>
      </View>
    );
  }
  const done = indicator.step === 100;
  return (
    <View style={styles.ring}>
      <ProgressRing
        size={RING}
        look={done ? 'done' : 'running'}
        progress={indicator.step === null ? null : indicator.step / 100}
        accessibilityLabel=""
        decorative
      />
      {/* The finished ring closes into a check, which takes the house's place. */}
      {done ? null : <View style={styles.house}>{renderIcon(HOME_TAB_INNER_SIZE)}</View>}
    </View>
  );
});

const styles = StyleSheet.create({
  ring: { width: RING, height: RING },
  house: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  mark: { position: 'absolute', top: -4, right: -7 },
});
