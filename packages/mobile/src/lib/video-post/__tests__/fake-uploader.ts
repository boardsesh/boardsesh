// The native uploader for the queue's tests. Like the real one it goes on without the app, so a test says when a part
// lands. What it decides by itself has its own tests: PartUploadsTests.swift and PartUploadsTest.kt.

import type { Handover, NativeTrouble, NativeUpload, NativeUploads } from '../native-upload';
import type { VideoPost } from '../video-post';
import type { FakeServer } from './fake-phone';

type Ledger = Handover & {
  owner: string;
  landed: Set<number>;
  inTheAir: number;
  trouble: NativeTrouble | null;
  failedTries: number;
  waitsFor: NativeUpload['waitsFor'];
};

export function fakeUploader(server: FakeServer) {
  const ledgers = new Map<string, Ledger>();
  const listeners = new Set<(id: string) => void>();
  const tell = (id: string) => listeners.forEach((listen) => listen(id));
  const phone = { isOn: true, isThere: true, goesOnAlone: true };
  const handovers: (Handover & { id: string })[] = [];
  const cancelled: string[] = [];
  const sweeps = { count: 0 };
  const cancel = (id: string) => {
    if (ledgers.delete(id)) {
      cancelled.push(id);
    }
  };

  const native: NativeUploads = {
    isOn: () => phone.isThere && phone.isOn,
    isThere: () => phone.isThere,
    read({ id, owner }: VideoPost) {
      const ledger = ledgers.get(id);
      if (ledger?.owner !== owner) {
        return null;
      }
      const { landed, inTheAir, trouble, failedTries, network, waitsFor } = ledger;
      const { goesOnAlone } = phone;
      return { landed: [...landed], inTheAir, trouble, failedTries, network, goesOnAlone, waitsFor };
    },
    async handOver({ id, owner }, handover) {
      handovers.push({ id, ...handover });
      const missing = new Set(handover.parts.map(({ number }) => number));
      const lost = new Set(handover.parts.filter(({ isLost }) => isLost).map(({ number }) => number));
      const landed = [...(ledgers.get(id)?.landed ?? [])].filter((part) => !missing.has(part) || !lost.has(part));
      const fresh = { inTheAir: 0, trouble: null, failedTries: 0, waitsFor: null };
      ledgers.set(id, { ...handover, ...fresh, owner, landed: new Set(landed) });
    },
    cancel,
    sweep: (isWanted) => {
      sweeps.count += 1;
      [...ledgers.keys()].filter((id) => !isWanted(id)).forEach(cancel);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    native,
    phone,
    ledgers,
    handovers,
    cancelled,
    /** The app is gone, and nobody listens any more. */
    appClosed: () => listeners.clear(),
    sweeps,
    clear: (keepOwner: string | null) =>
      [...ledgers].filter(([, { owner }]) => owner !== keepOwner).forEach(([id]) => cancel(id)),
    /** Sends this many of the parts that are left, all of them without a number. */
    send(id: string, count = Infinity) {
      const ledger = ledgers.get(id);
      const left = ledger?.parts.filter(({ number }) => !ledger.landed.has(number)) ?? [];
      for (const { number, url } of left.slice(0, count)) {
        if (!ledger || ledger.trouble) {
          return;
        }
        try {
          server.receive(url);
          ledger.landed.add(number);
        } catch {
          ledger.trouble = 'refused';
        }
        tell(id);
      }
    },
    change(id: string, change: Partial<Pick<Ledger, 'trouble' | 'failedTries' | 'landed' | 'inTheAir' | 'waitsFor'>>) {
      Object.assign(ledgers.get(id) ?? {}, change);
      tell(id);
    },
  };
}
export type FakeUploader = ReturnType<typeof fakeUploader>;
