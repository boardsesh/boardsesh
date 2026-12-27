// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24 }) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'card' }));

import { usePageTop, WholeScreenContext } from '../use-page-top';

it('leaves room for the status bar of an iPad in the player, and not on a card', () => {
  const inPlayer = ({ children }: { children: ReactNode }) => <WholeScreenContext value>{children}</WholeScreenContext>;
  expect(renderHook(() => usePageTop()).result.current).toBe(0);
  expect(renderHook(() => usePageTop(), { wrapper: inPlayer }).result.current).toBe(24);
});
