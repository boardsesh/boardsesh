import { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import type { PlatformOS } from '../../theme/size-class';
import { resolveCreateClimbPresentation, type CreateClimbPresentation } from './create-climb-presentation';

/** The route's presentation for the live window (see create-climb-presentation.ts). */
export function useCreateClimbPresentation(): CreateClimbPresentation {
  const { width, height } = useWindowDimensions();
  return useMemo(
    () =>
      resolveCreateClimbPresentation({
        platformOS: Platform.OS as PlatformOS,
        isPad: Platform.OS === 'ios' && Platform.isPad === true,
        width,
        height,
        screenShortSide: Math.min(width, height),
      }),
    [width, height],
  );
}
