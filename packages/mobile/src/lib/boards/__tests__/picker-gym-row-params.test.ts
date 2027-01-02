import { expect, it } from 'vitest';
import { pickerGymRowParams, readPickerGymRow } from '../picker-gym-row-params';

it.each([
  { gymUuid: 'crux', leadUuids: ['kilter'] },
  { gymUuid: 'crux', leadUuids: [] },
  { gymUuid: null, leadUuids: ['kilter', 'moon'] },
])('reads back what the opener asked for: %o', (request) => {
  expect(readPickerGymRow(pickerGymRowParams(request))).toEqual(request);
});

it('is no row for an opener that asked for none', () => {
  expect(readPickerGymRow({})).toBeNull();
  expect(readPickerGymRow({ rowGym: '', rowBoards: ',' })).toBeNull();
});
