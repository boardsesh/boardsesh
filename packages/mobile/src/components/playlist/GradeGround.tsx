import { memo } from 'react';
import { Image, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import grainSource from '@boardsesh/frosted-bokeh/grain.png';

const GRADIENT_START = { x: 0, y: 0 };
const GRADIENT_END = { x: 1, y: 1 };
/** How strong the grain is over the ground. White keeps 4.5:1 through it. */
const GRAIN_OPACITY = 0.06;

export type GradeGroundProps = {
  stops: readonly [string, string, ...string[]];
  /** Where each stop sits, 0 to 1. Evenly spread without it. */
  locations?: readonly [number, number, ...number[]];
};

/** A cover's ground: its stops corner to corner, and a soft grain so it reads as print, not a flat fill. */
export const GradeGround = memo(function GradeGround({ stops, locations }: GradeGroundProps) {
  return (
    <>
      <LinearGradient
        colors={stops}
        locations={locations}
        start={GRADIENT_START}
        end={GRADIENT_END}
        style={StyleSheet.absoluteFill}
      />
      <Image source={grainSource} resizeMode="repeat" style={styles.grain} />
    </>
  );
});

const styles = StyleSheet.create({
  grain: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    opacity: GRAIN_OPACITY,
  },
});
