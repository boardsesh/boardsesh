// Whether this phone is cutting a video for a post right now. That stops when the phone locks, so it is kept awake for
// it. Not for one that waits for a signal, for Wi-Fi, for an answer or for its turn.

const listeners = new Set<() => void>();
let atWork = 0;

const count = (change: number) => {
  atWork += change;
  listeners.forEach((listener) => listener());
};

export const isCutting = () => atWork > 0;

export function subscribeCutting(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function whileCutting<Cut>(cut: () => Promise<Cut>): Promise<Cut> {
  count(1);
  try {
    return await cut();
  } finally {
    count(-1);
  }
}
