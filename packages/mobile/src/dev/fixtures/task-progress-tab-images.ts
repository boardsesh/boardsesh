import type { ImageSourcePropType } from 'react-native';

/** Story only: pre-drawn Home tab icons, black plus alpha, so the tab bar tints them. */
type TabImages = { outline: ImageSourcePropType; filled: ImageSourcePropType };

export const RING_STEPS = [0, 25, 50, 75, 100] as const;
export type RingStep = (typeof RING_STEPS)[number];

export const RING_IMAGES: Record<RingStep, TabImages> = {
  0: {
    outline: require('./task-progress-tab/ring-0-outline.png') as ImageSourcePropType,
    filled: require('./task-progress-tab/ring-0-filled.png') as ImageSourcePropType,
  },
  25: {
    outline: require('./task-progress-tab/ring-25-outline.png') as ImageSourcePropType,
    filled: require('./task-progress-tab/ring-25-filled.png') as ImageSourcePropType,
  },
  50: {
    outline: require('./task-progress-tab/ring-50-outline.png') as ImageSourcePropType,
    filled: require('./task-progress-tab/ring-50-filled.png') as ImageSourcePropType,
  },
  75: {
    outline: require('./task-progress-tab/ring-75-outline.png') as ImageSourcePropType,
    filled: require('./task-progress-tab/ring-75-filled.png') as ImageSourcePropType,
  },
  100: {
    outline: require('./task-progress-tab/ring-100-outline.png') as ImageSourcePropType,
    filled: require('./task-progress-tab/ring-100-filled.png') as ImageSourcePropType,
  },
};

export const ATTENTION_IMAGES: TabImages = {
  outline: require('./task-progress-tab/attention-outline.png') as ImageSourcePropType,
  filled: require('./task-progress-tab/attention-filled.png') as ImageSourcePropType,
};
