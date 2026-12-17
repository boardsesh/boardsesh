import type { ReactNode } from 'react';

export function ShareTargetProvider({ children }: { children: ReactNode; recordedSession?: boolean }) {
  return <>{children}</>;
}
