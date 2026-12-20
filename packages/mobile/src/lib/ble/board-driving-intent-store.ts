export type BoardDrivingPickWindow = Readonly<{ phase: 'arming' | 'live'; lease: object }>;

/** A selected controller's ephemeral pick policy; never a persisted drive preference. */
type BoardDrivingIntent = { owner: object; read: () => BoardDrivingPickWindow | false };

let intent: BoardDrivingIntent | null = null;
const listeners = new Set<() => void>();

export function notifyBoardDrivingIntent(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** A stopped selected controller returns false; null leaves picks to the legacy drive. */
export function getBoardDrivingIntent(): BoardDrivingPickWindow | false | null {
  if (!intent) {
    return null;
  }
  return intent.read();
}

/** Only the owner that installed a projection may remove it. */
export function registerBoardDrivingIntent(owner: object, read: () => BoardDrivingPickWindow | false): () => void {
  const registration = { owner, read };
  intent = registration;
  notifyBoardDrivingIntent();
  return () => {
    if (intent === registration) {
      intent = null;
      notifyBoardDrivingIntent();
    }
  };
}

export function subscribeBoardDrivingIntent(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
