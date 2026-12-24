import { useEffect } from 'react';
import type { CompareScreenProps } from './CompareScreen';

/** Compare needs videos kept on the phone. Nothing links here in the browser app, so a typed address goes back. */
export function CompareScreen({ onClose }: CompareScreenProps) {
  useEffect(onClose, [onClose]);
  return null;
}
