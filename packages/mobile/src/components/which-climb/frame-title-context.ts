import type { SharedRef } from 'expo-modules-core/types';
import { createContext, useContext, type ReactNode } from 'react';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';

export type Named = Extract<ClimbItem, { kind: 'climb' }>;
export type Title = { match: Named; screenshot: boolean };
export type Caption = {
  inspect: (still: SharedRef<'image'>) => Promise<void>;
  clear: () => void;
  pick: () => void;
  status?: 'picking' | 'empty';
  title?: Title;
  renderClimb: (item: ClimbItem) => ReactNode;
};
export const FrameTitleContext = createContext<Caption | null>(null);
export const useFrameTitle = () => useContext(FrameTitleContext);
