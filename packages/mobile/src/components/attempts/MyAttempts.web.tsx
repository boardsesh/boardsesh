import { useEffect } from 'react';
import type { MyAttemptsProps } from './MyAttempts';

export function MyAttempts({ onClose }: MyAttemptsProps) {
  useEffect(onClose, [onClose]);
  return null;
}
