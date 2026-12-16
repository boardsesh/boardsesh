import { useCallback, useRef, useState } from 'react';

type VirtualWallHold = {
  boardUuid: string | undefined;
  boardId: number | null;
  connectionSeqAtTake: number;
  controller: AbortController;
};

// A local take lets the auto-sender report a climb immediately. A shared
// accessory must additionally wait for this specific take to reach the server.
export function useVirtualWallHold() {
  const virtualWallHoldRef = useRef<VirtualWallHold | null>(null);
  const [virtualWallHeld, setVirtualWallHeld] = useState(false);
  const [reportedVirtualBoardUuid, setReportedVirtualBoardUuid] = useState<string | null>(null);

  const beginHold = useCallback((hold: Omit<VirtualWallHold, 'controller'>) => {
    virtualWallHoldRef.current = { ...hold, controller: new AbortController() };
    setReportedVirtualBoardUuid(null);
    setVirtualWallHeld(true);
  }, []);

  const trackWallReport = useCallback(async (send: () => Promise<boolean>, isCurrent: () => boolean) => {
    const hold = virtualWallHoldRef.current;
    const accepted = await send();
    if (accepted && hold && virtualWallHoldRef.current === hold && isCurrent()) {
      setReportedVirtualBoardUuid(hold.boardUuid ?? null);
    }
    return accepted;
  }, []);

  const endHold = useCallback(() => {
    const hold = virtualWallHoldRef.current;
    if (!hold) {
      return null;
    }
    virtualWallHoldRef.current = null;
    hold.controller.abort();
    setReportedVirtualBoardUuid(null);
    setVirtualWallHeld(false);
    return hold;
  }, []);

  return { virtualWallHoldRef, virtualWallHeld, reportedVirtualBoardUuid, beginHold, trackWallReport, endHold };
}
