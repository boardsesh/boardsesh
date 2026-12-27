import { act, fireEvent, screen, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { hasRead, starts } from './attempt-harness';
import { alive, press, settled } from './watching';

// What a climber taps on the page of a private attempt, and what it shows. A test imports `attempt-harness` first.

export const on = (index: number) => within(screen.getByTestId(`page ${index}`));
export const words = (index: number) => on(index).getByTestId('page-words').textContent ?? '';
export const menu = (index = 0) =>
  within(on(index).getByRole('group'))
    .getAllByRole('button')
    .map(({ textContent }) => textContent);
export const enabled = () =>
  within(on(0).getByRole('group'))
    .getAllByRole<HTMLButtonElement>('button')
    .flatMap(({ disabled, textContent }) => (disabled ? [] : [textContent]));
export const isLoading = () => on(0).queryByLabelText('Getting the video ready') !== null;
export const loads = () => act(async () => await vi.dynamicImportSettled());
/** A sheet is a file of its own, which only loads once the players before it are gone. */
export const taps = async (name: string) => {
  press(name);
  await loads();
  await loads();
  await settled();
};
export const picks = async (name: string) => {
  fireEvent.click(screen.getByRole('radio', { name }));
  await settled();
};
/** Two pages with a player, once more. */
export const again = async () => {
  await starts('one');
  await hasRead('one');
  await starts('two');
  expect(files()).toEqual(['one.mp4', 'two.mp4']);
};
export const files = () =>
  alive().map(({ source }) => (typeof source === 'string' ? source : source.uri).split('/').at(-1));
