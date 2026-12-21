'use client';

// The kiosk's comp feed: one `boardComp` subscription per distinct board on
// the hub's shared graphql-ws client, and the decision what the TV does with
// them (`decideKioskCompDisplay`). Readers: the takeover overlay, the lead-up
// card in the rail column, and the session rail, which leaves the comp's lit
// climbs out.
//
// No provider (the embed widgets, the editor preview) reads as "no comp". A
// kiosk whose layout hides comps still subscribes: it never shows a comp
// screen, but its session rail must still leave the comp's lit climbs out.

import React, { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { compBoardWindow, decideKioskCompDisplay, type CompBoardWindow, type KioskCompDisplay } from '@boardsesh/kiosk';
import { KioskWsClientContext } from '../presence/kiosk-ws-client-context';
import { subscribeKioskBoardComp, type KioskCompFeedEntry } from './kiosk-comp-subscription';

export type KioskCompState = {
  entries: ReadonlyMap<string, KioskCompFeedEntry>;
  display: KioskCompDisplay;
};

const NO_ENTRIES: ReadonlyMap<string, KioskCompFeedEntry> = new Map();
const NO_COMP: KioskCompState = { entries: NO_ENTRIES, display: { mode: 'normal' } };
const NO_WINDOWS: ReadonlyMap<number, CompBoardWindow> = new Map();

const KioskCompContext = createContext<KioskCompState>(NO_COMP);

export function KioskCompFeeds({
  boardUuids,
  hideComps,
  children,
}: {
  /** Distinct board uuids, in slot order: the first board wins a tie. */
  boardUuids: string[];
  hideComps: boolean;
  children: ReactNode;
}) {
  const client = useContext(KioskWsClientContext);
  const [entries, setEntries] = useState<ReadonlyMap<string, KioskCompFeedEntry>>(NO_ENTRIES);
  // A fresh array arrives on every render; subscribe on what it holds.
  const boardKey = boardUuids.join(',');

  useEffect(() => {
    if (client === null || boardKey === '') {
      return;
    }
    const stops = boardKey.split(',').map((boardUuid) =>
      subscribeKioskBoardComp(client, boardUuid, (entry) => {
        setEntries((current) => new Map(current).set(boardUuid, entry));
      }),
    );
    return () => {
      for (const stop of stops) {
        stop();
      }
      // The streams are gone: show the normal kiosk until new ones report.
      setEntries(NO_ENTRIES);
    };
  }, [client, boardKey]);

  const state = useMemo<KioskCompState>(() => {
    const feeds = boardKey === '' ? [] : boardKey.split(',');
    const display = decideKioskCompDisplay(
      feeds.map((boardUuid) => ({ boardUuid, snapshot: entries.get(boardUuid)?.snapshot ?? null })),
      { hideComps },
    );
    return { entries, display };
  }, [entries, boardKey, hideComps]);

  return <KioskCompContext.Provider value={state}>{children}</KioskCompContext.Provider>;
}

export function useKioskComp(): KioskCompState {
  return useContext(KioskCompContext);
}

/**
 * The comp window per board id, for boards whose comp has started. Lit climbs
 * inside it are the comp's lighting device, so the session rail skips them.
 */
export function useKioskCompBoardWindows(
  boards: ReadonlyArray<{ boardId: number; boardUuid: string }>,
): ReadonlyMap<number, CompBoardWindow> {
  const { entries } = useKioskComp();
  return useMemo(() => {
    const windows = new Map<number, CompBoardWindow>();
    for (const board of boards) {
      const snapshot = entries.get(board.boardUuid)?.snapshot ?? null;
      const window = snapshot ? compBoardWindow(snapshot) : null;
      if (window !== null) {
        windows.set(board.boardId, window);
      }
    }
    return windows.size === 0 ? NO_WINDOWS : windows;
  }, [entries, boards]);
}
