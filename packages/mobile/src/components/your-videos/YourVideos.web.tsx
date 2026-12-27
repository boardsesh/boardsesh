import { useEffect } from 'react';
import type { YourVideosProps } from './YourVideos';

/** Private videos are only on the phone. Nothing links here in the browser app, so a typed address goes back. */
export function YourVideos({ onClose }: YourVideosProps) {
  useEffect(onClose, [onClose]);
  return null;
}
