import type { ReactNode } from 'react';

/** The browser app has no videos of its own to post. */
export function VideoPostHost({ children }: { isPane?: boolean; children: ReactNode }) {
  return children;
}
