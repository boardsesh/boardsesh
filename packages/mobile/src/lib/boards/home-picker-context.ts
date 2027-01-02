import { createContext, type RefObject } from 'react';

/**
 * Whether the picker around a screen was opened from Home's pill, or to ask "Which board?". `app/boards/_layout.tsx` holds one for as long as
 * its picker is open: the screens pushed over the list, such as the gym page, don't get the list's params.
 */
export const HomePickerContext = createContext<RefObject<boolean> | null>(null);
