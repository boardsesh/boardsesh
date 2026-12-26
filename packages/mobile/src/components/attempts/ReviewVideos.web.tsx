import { useEffect } from 'react';
import type { ReviewVideosProps } from './ReviewVideos';

export function ReviewVideos({ onClose }: ReviewVideosProps) {
  useEffect(onClose, [onClose]);
  return null;
}
