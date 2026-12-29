import { useEffect } from 'react';
import type { ImportWizardProps } from './ImportWizard';

export function ImportWizard({ onClose }: ImportWizardProps) {
  useEffect(onClose, [onClose]);
  return null;
}
