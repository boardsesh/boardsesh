import type { ComponentProps } from 'react';
import type { Pressable as NativePressable } from 'react-native';
import { vi } from 'vitest';
import './no-log-videos';

// What the suites about the whole logbook leave out. Import it before the logbook.
vi.mock('../../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: ComponentProps<typeof NativePressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
