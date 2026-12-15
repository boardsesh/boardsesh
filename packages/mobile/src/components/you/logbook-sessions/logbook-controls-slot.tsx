// The capsule row is data row 0 of the session list. It reaches its cell
// through context, not through `renderItem`'s closure: the capsules change on
// every filter tap, and a new `renderItem` would re-run every visible cell.

import { createContext, useContext, type ReactNode } from 'react';

export const LogbookControlsContext = createContext<ReactNode>(null);

export function LogbookControlsSlot() {
  return <>{useContext(LogbookControlsContext)}</>;
}
