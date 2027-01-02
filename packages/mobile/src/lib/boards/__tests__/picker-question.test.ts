import { expect, it } from 'vitest';
import {
  isPickerOpen,
  nextPickerQuestion,
  notePickerQuestionShown,
  pickerAsking,
  wasPickerQuestionShown,
} from '../picker-question';

const picker = (key: string, rowAsks?: string, pushed: object[] = []) => ({
  key,
  name: 'boards',
  state: {
    key: `${key}-stack`,
    index: pushed.length,
    routes: [{ key: 'index', name: 'index', params: { returnTo: '/(tabs)/climbs', rowAsks } }, ...pushed],
  },
});
const open = (...routes: object[]) => ({
  key: 'root',
  index: 0,
  routes: [{ key: 'slot', name: '__root', state: { key: 'app', index: routes.length, routes: [TABS, ...routes] } }],
});
const TABS = { key: 'tabs', name: '(tabs)' };

it('gives every question an id of its own', () => {
  expect(nextPickerQuestion()).not.toBe(nextPickerQuestion());
});

it('finds the picker with that question in it, behind its own screens too, and no other', () => {
  const pushed = [{ key: 'gym', name: 'gym/[gym]', params: { gym: 'crux' } }];
  expect(pickerAsking(open(picker('pill'), picker('asks', '7', pushed)), '7')).toBe('asks');
  expect(pickerAsking(open(picker('pill'), picker('asks', '6')), '7')).toBeNull();
  // Just pushed, with nothing in it yet.
  expect(pickerAsking(open({ key: 'asks', name: 'boards' }), '7')).toBeNull();
  expect(pickerAsking(undefined, '7')).toBeNull();
});

it('knows a picker as open for as long as it is in the stack, whatever lies over it', () => {
  expect(isPickerOpen(open(picker('asks', '7'), { key: 'map', name: 'gym-map' }), 'asks')).toBe(true);
  expect(isPickerOpen(open({ key: 'map', name: 'gym-map' }), 'asks')).toBe(false);
  expect(isPickerOpen(open(picker('later', '8')), 'asks')).toBe(false);
});

it('knows which question was on screen', () => {
  notePickerQuestionShown('7');
  expect([wasPickerQuestionShown('7'), wasPickerQuestionShown('8')]).toEqual([true, false]);
});
