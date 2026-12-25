import { useEffect } from 'react';
import type { ShareVideoScreenProps } from './ShareVideoScreen';

/** No other app can share a video with the browser app, so a typed address goes back. */
export function ShareVideoScreen({ onClose }: ShareVideoScreenProps) {
  useEffect(onClose, [onClose]);
  return null;
}
