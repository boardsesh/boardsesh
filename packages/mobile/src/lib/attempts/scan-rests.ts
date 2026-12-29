// What the check of how videos end makes room for. It goes on with its review closed, so it can meet the camera, or a
// video that is cut, drawn or joined: those need the same parts of the phone, and the climber waits for them. Whoever
// does such work says so here, and the check waits (`ending-scan-engine.ts`).

const listeners = new Set<() => void>();
const working = new Set<symbol>();
const tell = () => listeners.forEach((listener) => listener());

export const isPhoneNeeded = (): boolean => working.size > 0;

/** Hears when `isPhoneNeeded` changed. */
export function subscribePhoneNeeded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** From now until the returned function is called. Calling it again does nothing. */
export function needPhone(): () => void {
  const work = Symbol('work');
  working.add(work);
  if (working.size === 1) {
    tell();
  }
  return () => {
    if (working.delete(work) && working.size === 0) {
      tell();
    }
  };
}

export async function whileScanRests<Made>(work: () => Promise<Made>): Promise<Made> {
  const done = needPhone();
  try {
    return await work();
  } finally {
    done();
  }
}
