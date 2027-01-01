import { useEffect, useRef, useState } from 'react';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';

type Save = {
  /** The log. */
  uuid: string;
  audience: PrivacyAudience;
  send: () => Promise<unknown>;
};

/**
 * Who can watch each log, saved one after the other. It belongs to the page and not to the sheet: a sheet that closes
 * and opens again meets the saves that are still on their way. They stop with the page, and what was not saved yet
 * stays what it was.
 */
export function useAudienceSaves() {
  const [isSaving, setSaving] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const waiting = useRef<Save[]>([]);
  const isRunning = useRef(false);
  /** What the server took since the sheet opened. What the screen reads can be behind that, or never catch up. */
  const taken = useRef(new Map<string, PrivacyAudience>());
  useEffect(
    () => () => {
      waiting.current = [];
    },
    [],
  );

  const save = async (saves: readonly Save[]) => {
    waiting.current.push(...saves);
    if (isRunning.current) {
      return;
    }
    isRunning.current = true;
    setSaving(true);
    let isRefused = false;
    for (let next = waiting.current.shift(); next; next = waiting.current.shift()) {
      const { uuid, audience, send } = next;
      if (taken.current.get(uuid) === audience) {
        continue;
      }
      // Without an answer nobody knows which one it has.
      taken.current.delete(uuid);
      try {
        await send();
        taken.current.set(uuid, audience);
      } catch {
        isRefused = true;
      }
    }
    isRunning.current = false;
    setFailed(isRefused);
    setSaving(false);
  };
  /** A sheet opens. What was saved elsewhere since the last one isn't known here. */
  const startOver = () => {
    taken.current.clear();
    setFailed(false);
  };
  return { save, startOver, isSaving, hasFailed };
}

export type AudienceSaves = ReturnType<typeof useAudienceSaves>;
