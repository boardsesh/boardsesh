import { useEffect } from 'react';
import type { VideoScreenProps } from './VideoScreen';

/** Videos posted here only play in the phone app. Nothing links here in the browser, so a typed address goes back. */
export function VideoScreen({ onClose }: VideoScreenProps) {
  useEffect(onClose, [onClose]);
  return null;
}
