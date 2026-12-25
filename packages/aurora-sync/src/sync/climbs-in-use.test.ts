import { describe, expect, it } from 'vitest';
import { matchCircuit, pickClimb } from './climbs-in-use';

const matches = {
  ranked: new Map([['Same Name', 'ranked']]),
  inUse: new Map([
    ['Same Name', new Set(['c', 'b', 'ranked'])],
    ['Only In Boardsesh', new Set(['b'])],
  ]),
  namesInFile: new Map(),
};
const on =
  (...climbUuids: string[]) =>
  (climbUuid: string) =>
    climbUuids.includes(climbUuid);

describe('pickClimb', () => {
  it('takes the climb it is on already before the ranked one', () => {
    expect(pickClimb(matches, 'Same Name', on('c'))).toBe('c');
  });

  it('takes the ranked climb when it is on that one too, and otherwise the lower id', () => {
    expect(pickClimb(matches, 'Same Name', on('b', 'c', 'ranked'))).toBe('ranked');
    expect(pickClimb(matches, 'Same Name', on('c', 'b'))).toBe('b');
  });

  it('takes the ranked climb when it is on none of them', () => {
    expect(pickClimb(matches, 'Same Name', on('another name'))).toBe('ranked');
  });

  it('finds nothing for a name the ranking has no climb for, unless it is on one already', () => {
    expect(pickClimb(matches, 'Only In Boardsesh', on())).toBeUndefined();
    expect(pickClimb(matches, 'Only In Boardsesh', on('b'))).toBe('b');
    expect(pickClimb(matches, 'Unknown', on('b'))).toBeUndefined();
  });
});

describe('matchCircuit', () => {
  const renamed = {
    ranked: new Map([
      ['In The File', 'listed'],
      ['In Boardsesh', 'another'],
    ]),
    inUse: new Map(['In The File', 'In Boardsesh'].map((name) => [name, new Set(['renamed'])])),
    namesInFile: new Map([['renamed', 'In The File']]),
  };
  const climbsInCircuit = new Set(['renamed']);

  it('takes a renamed climb for the name it has in the file when the circuit has both names', () => {
    const expected = { 'In The File': 'renamed', 'In Boardsesh': 'another' };
    for (const climbNames of [
      ['In The File', 'In Boardsesh'],
      ['In Boardsesh', 'In The File'],
    ]) {
      expect(Object.fromEntries(matchCircuit(renamed, climbNames, climbsInCircuit))).toEqual(expected);
    }
  });

  it('takes it for its name in Boardsesh when the circuit has only that one', () => {
    expect([...matchCircuit(renamed, ['In Boardsesh', 'Unknown'], climbsInCircuit)]).toEqual([
      ['In Boardsesh', 'renamed'],
    ]);
  });

  it('does not find the other name when the ranking has the same climb for it', () => {
    const onlyOne = { ...renamed, ranked: new Map([['In Boardsesh', 'renamed']]) };
    for (const climbNames of [
      ['In The File', 'In Boardsesh'],
      ['In Boardsesh', 'In The File'],
    ]) {
      expect([...matchCircuit(onlyOne, climbNames, climbsInCircuit)]).toEqual([['In The File', 'renamed']]);
    }
    expect([...matchCircuit(onlyOne, ['In Boardsesh'], climbsInCircuit)]).toEqual([['In Boardsesh', 'renamed']]);
  });

  it('takes the ranked climbs for a new circuit', () => {
    expect([...matchCircuit(renamed, ['In Boardsesh', 'In The File']).values()]).toEqual(['another', 'listed']);
  });
});
