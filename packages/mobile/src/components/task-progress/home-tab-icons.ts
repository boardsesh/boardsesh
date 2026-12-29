import type { ImageSourcePropType } from 'react-native';
import type { HomeTabIndicator } from '@boardsesh/long-tasks';

// Template images for the native tab bar, which can only draw a picture. Made by
// scripts/generate-task-tab-icons.ts: run it again rather than editing them.

type TabImages = { default: ImageSourcePropType; selected: ImageSourcePropType };

const RING_IMAGES: Record<0 | 25 | 50 | 75 | 100, TabImages> = {
  0: {
    default: require('../../../assets/task-tab/ring-0-outline.png') as ImageSourcePropType,
    selected: require('../../../assets/task-tab/ring-0-filled.png') as ImageSourcePropType,
  },
  25: {
    default: require('../../../assets/task-tab/ring-25-outline.png') as ImageSourcePropType,
    selected: require('../../../assets/task-tab/ring-25-filled.png') as ImageSourcePropType,
  },
  50: {
    default: require('../../../assets/task-tab/ring-50-outline.png') as ImageSourcePropType,
    selected: require('../../../assets/task-tab/ring-50-filled.png') as ImageSourcePropType,
  },
  75: {
    default: require('../../../assets/task-tab/ring-75-outline.png') as ImageSourcePropType,
    selected: require('../../../assets/task-tab/ring-75-filled.png') as ImageSourcePropType,
  },
  100: {
    default: require('../../../assets/task-tab/ring-100-outline.png') as ImageSourcePropType,
    selected: require('../../../assets/task-tab/ring-100-filled.png') as ImageSourcePropType,
  },
};

const UNKNOWN_IMAGES: TabImages = {
  default: require('../../../assets/task-tab/ring-unknown-outline.png') as ImageSourcePropType,
  selected: require('../../../assets/task-tab/ring-unknown-filled.png') as ImageSourcePropType,
};

const ATTENTION_IMAGES: TabImages = {
  default: require('../../../assets/task-tab/attention-outline.png') as ImageSourcePropType,
  selected: require('../../../assets/task-tab/attention-filled.png') as ImageSourcePropType,
};

/** Null for the plain house: the bar keeps its own symbol. */
export function homeTabImages(indicator: HomeTabIndicator): TabImages | null {
  switch (indicator.kind) {
    case 'none':
      return null;
    case 'attention':
      return ATTENTION_IMAGES;
    case 'ring':
      return indicator.step === null ? UNKNOWN_IMAGES : RING_IMAGES[indicator.step];
  }
}
