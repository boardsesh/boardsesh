import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

// Who presents the Comp sheet when the wall button's comp state is tapped
// (epic #8916, slice 7). A native sheet must be mounted under the view
// controller it presents from (docs/mobile/mobile-sheets-vs-routes.md), so each
// player mounts its own host. The newest host mounted is the one on top (the
// player's modal over the iPad's pane, say), so a request goes to it alone.

type HostToken = object;

let hosts: HostToken[] = [];
let openHost: HostToken | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getOpenHost(): HostToken | null {
  return openHost;
}

/** Opens the Comp sheet in the top host. Nothing happens with no host mounted. */
export function requestCompSheet(): void {
  const top = hosts.at(-1) ?? null;
  if (top === null || openHost === top) {
    return;
  }
  openHost = top;
  notify();
}

/** For tests. */
export function resetCompSheetStore(): void {
  hosts = [];
  openHost = null;
  notify();
}

/**
 * Registers a Comp sheet host while mounted. `visible` is true while this host
 * should present the sheet; `close` dismisses it (the sheet's own Close, a pan
 * down). A host unmounting while open closes it.
 */
export function useCompSheetHost(): { visible: boolean; close: () => void } {
  const tokenRef = useRef<HostToken | null>(null);
  if (tokenRef.current === null) {
    tokenRef.current = {};
  }
  const token = tokenRef.current;
  useEffect(() => {
    hosts = [...hosts, token];
    return () => {
      hosts = hosts.filter((host) => host !== token);
      if (openHost === token) {
        openHost = null;
        notify();
      }
    };
  }, [token]);
  const current = useSyncExternalStore(subscribe, getOpenHost, getOpenHost);
  const close = useCallback(() => {
    if (openHost === token) {
      openHost = null;
      notify();
    }
  }, [token]);
  return { visible: current === token, close };
}
