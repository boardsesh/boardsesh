import { createContext } from 'react';
import type { useTapGesture } from 'react-native-gesture-handler';

export type RowTap = ReturnType<typeof useTapGesture>;

/**
 * The tap of the swipe row around a picture. The picture's own tap goes before it (`LogVideoThumb`). Null
 * where the picture is not inside a row that listens to taps.
 */
export const RowTapContext = createContext<RowTap | null>(null);
