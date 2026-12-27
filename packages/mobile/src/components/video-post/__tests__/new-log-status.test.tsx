// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: [] }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: string }) => <span>{children}</span> }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../../SegmentedControl', () => ({ SegmentedControl: () => <div data-testid="segmented" /> }));

import { NewLogStatus } from '../NewLogForm';
import { native, resetNative } from './fake-native';

afterEach(() => {
  cleanup();
  resetNative();
});

const form = { status: 'send', tries: 3 } as const;

it('keeps the three side by side at the default text size', () => {
  render(<NewLogStatus form={form} onChange={() => {}} />);
  expect(screen.queryByTestId('segmented')).not.toBeNull();
  expect(screen.queryAllByRole('tab')).toHaveLength(0);
});

it('puts each on its own line from large text, and says which one is chosen', () => {
  native.fontScale = 1.3;
  const onChange = vi.fn();
  render(<NewLogStatus form={form} onChange={onChange} />);
  const choices = screen.getAllByRole('tab');
  expect(choices.map((choice) => choice.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  fireEvent.click(choices[2]);
  expect(onChange).toHaveBeenCalledWith({ ...form, status: 'attempt' });
});
