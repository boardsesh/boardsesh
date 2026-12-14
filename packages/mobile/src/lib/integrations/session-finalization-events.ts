import { getCredentialGeneration } from '../privacy/privacy-cache';

// A session must keep its recoverable identity until the app-level capture
// owner confirms persistence, including during cold-start provider setup.
type CaptureSessionEnd = (sessionId: string) => Promise<void>;
let capture: CaptureSessionEnd | null = null;
const changeListeners = new Set<() => void>();

export function subscribeIntegrationFinalizationChanges(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function notifyIntegrationFinalizationChanges(): void {
  for (const listener of changeListeners) {
    listener();
  }
}

const waiting = new Set<{
  sessionId: string;
  generation: number;
  resolve: () => void;
  reject: (error: unknown) => void;
}>();

export function registerIntegrationSessionEndCapture(handler: CaptureSessionEnd): () => void {
  capture = handler;
  for (const pending of waiting) {
    waiting.delete(pending);
    if (pending.generation !== getCredentialGeneration()) {
      pending.reject(new Error('Integration account changed'));
    } else {
      void handler(pending.sessionId).then(pending.resolve, pending.reject);
    }
  }
  return () => {
    if (capture === handler) {
      capture = null;
    }
  };
}

export function rememberIntegrationSessionEnd(sessionId: string): Promise<void> {
  if (capture) {
    return capture(sessionId);
  }
  return new Promise((resolve, reject) => {
    waiting.add({ sessionId, generation: getCredentialGeneration(), resolve, reject });
  });
}
