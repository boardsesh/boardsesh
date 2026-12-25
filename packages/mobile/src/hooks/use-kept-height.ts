import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

/**
 * For a row where something else stands in for a while: it stays at least as tall as it was, so what is
 * under it doesn't move when the stand-in comes and goes. The stand-in is in the middle of it. Spread the
 * result on the row.
 */
export function useKeptHeight(isStandIn: boolean) {
  const [height, setHeight] = useState(0);
  const onLayout = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      if (!isStandIn) {
        setHeight(nativeEvent.layout.height);
      }
    },
    [isStandIn],
  );
  return { onLayout, style: isStandIn ? ({ minHeight: height, justifyContent: 'center' } as const) : undefined };
}
