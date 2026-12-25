import { useEffect } from 'react';
import type { PostVideoScreenProps } from './PostVideoScreen';

/** Posting needs a video kept on the phone. Nothing links here in the browser app, so a typed address goes back. */
export function PostVideoScreen({ onClose }: PostVideoScreenProps) {
  useEffect(onClose, [onClose]);
  return null;
}
