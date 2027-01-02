import { expect, it } from 'vitest';
import type { PickerTopBoard, PickerTopView } from '../picker-top-view';
import { pickerTopBelowGymRow } from '../picker-top-below-gym-row';

const top = (uuid: string) => ({ board: { uuid } }) as PickerTopBoard;
const view = (content: object) => ({ notice: { kind: 'permission_card' }, content }) as PickerTopView<PickerTopBoard>;
const atGym = (...uuids: string[]) => view({ kind: 'at_gym', gymUuid: 'crux', rows: uuids.map(top) });
const SHOWN = new Set(['kilter', 'moon']);

it('leaves out At {gym} when the row above has all of it, and keeps what the scan has to say', () => {
  expect(pickerTopBelowGymRow(atGym('moon', 'kilter'), SHOWN)).toEqual(view({ kind: 'none' }));
});

it('keeps the boards that are not above', () => {
  expect(pickerTopBelowGymRow(atGym('moon', 'far'), SHOWN)).toEqual(atGym('far'));
});

it('leaves out a board heard nearby that is above, and no other', () => {
  const hero = (uuid: string) => view({ kind: 'hero', board: top(uuid) });
  expect(pickerTopBelowGymRow(hero('moon'), SHOWN).content).toEqual({ kind: 'none' });
  expect(pickerTopBelowGymRow(hero('far'), SHOWN)).toEqual(hero('far'));
});

it('is the same view when nothing is above', () => {
  const same = atGym('moon');
  expect(pickerTopBelowGymRow(same, undefined)).toBe(same);
  expect(pickerTopBelowGymRow(same, new Set(['far']))).toBe(same);
});
