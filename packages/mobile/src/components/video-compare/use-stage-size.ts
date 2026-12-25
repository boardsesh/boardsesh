import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import type { Size } from './stage-layout';

export function useStageSize() {
  const [stage, setStage] = useState<Size | null>(null);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    setStage((known) => (known?.width === width && known.height === height ? known : { width, height }));
  }, []);
  return { stage, measure };
}
