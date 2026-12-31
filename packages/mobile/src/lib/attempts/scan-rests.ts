// What the check of how videos end makes room for. It goes on with its review closed, so it can meet the camera, or a
// video that is cut, drawn or joined: those need the same parts of the phone, and the climber waits for them. Whoever
// does such work says so here, and the check waits (`ending-scan-engine.ts`).

const listeners = new Set<() => void>();
const requests = new Set<(owner?: AbortSignal) => void>();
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

/** A split search owns the phone during inference, but yields to the camera, editor or tester even then. */
export function onOtherPhoneRequest(owner: AbortSignal, interrupt: () => void): () => void {
  const requested = (request?: AbortSignal) => {
    if (request !== owner) {
      interrupt();
    }
  };
  requests.add(requested);
  return () => {
    requests.delete(requested);
  };
}

/** From now until the returned function is called. Calling it again does nothing. */
export function needPhone(owner?: AbortSignal): () => void {
  const work = Symbol('work');
  working.add(work);
  requests.forEach((request) => request(owner));
  if (working.size === 1) {
    tell();
  }
  return () => {
    if (working.delete(work) && working.size === 0) {
      tell();
    }
  };
}

/** Longer than any cut, drawing or look at one video takes. After it the work is taken for one that never answers. */
export const LONGEST_REST_MS = 30 * 60_000;

/**
 * The check waits while `work` goes on, but not on work that never answers: it goes on when `signal` is aborted, and
 * after `LONGEST_REST_MS`. Only the wait ends then. What `work` promised still comes, so its caller can clean up.
 */
export async function whileScanRests<Made>(work: () => Promise<Made>, signal?: AbortSignal): Promise<Made> {
  const letGo = needPhone(signal);
  const ceiling = setTimeout(letGo, LONGEST_REST_MS);
  const over = () => {
    clearTimeout(ceiling);
    signal?.removeEventListener('abort', over);
    letGo();
  };
  signal?.addEventListener('abort', over);
  if (signal?.aborted) {
    over();
  }
  try {
    return await work();
  } finally {
    over();
  }
}
