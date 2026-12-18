import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

export type RegisterHighlightHost = (present: (sheet: ReactNode) => void) => () => void;
export const HighlightHostContext = createContext<RegisterHighlightHost | null>(null);

// Native sheets must present from inside the current modal route, even when a
// climb action came from the menu provider mounted above the navigator.
export function HighlightShareHost() {
  const register = useContext(HighlightHostContext);
  const [sheet, setSheet] = useState<ReactNode>(null);
  useLayoutEffect(() => register?.(setSheet), [register]);
  return sheet;
}
