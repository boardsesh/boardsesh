import { describe, expect, it } from 'vitest';
import { utf8Bytes, wifiFormInput, wifiFormProblem, type WifiForm } from '../guest-wifi-network';

const FORM: WifiForm = { ssid: 'Cellar_Guest', sharesPassword: true, password: 'climbhard', isOpen: false };
const problemOf = (changes: Partial<WifiForm>) => wifiFormProblem({ ...FORM, ...changes });

describe('the name', () => {
  it.each([
    ['', 'empty'],
    ['a'.repeat(32), null],
    ['a'.repeat(33), 'tooLong'],
    // 16 letters of two bytes each fill it.
    ['à'.repeat(16), null],
    ['à'.repeat(17), 'tooLong'],
    ['   ', 'unusable'],
    ['\u200b', 'unusable'],
    ['Cellar\nGuest', 'unusable'],
    [' Cellar Guest ', null],
  ] as const)('%j is %s', (ssid, problem) => {
    expect(problemOf({ ssid })).toEqual({ ssid: problem, password: null });
  });

  it('counts bytes as the network does', () => {
    expect(['a', 'à', '墙', '\u{1F9D7}', '\ud83e'].map(utf8Bytes)).toEqual([1, 2, 3, 4, 3]);
  });
});

describe('the password', () => {
  it.each([
    ['', 'empty'],
    ['1234567', 'unusable'],
    ['12345678', null],
    ['a'.repeat(63), null],
    ['a'.repeat(64), 'unusable'],
    ['contraseña', 'unusable'],
    [' climb hard ', null],
  ] as const)('%j is %s', (password, problem) => {
    expect(problemOf({ password })).toEqual({ ssid: null, password: problem });
  });

  it('can be anything while it isn’t shared', () => {
    expect(problemOf({ sharesPassword: false, password: 'x' }).password).toBeNull();
  });
});

describe('what is sent', () => {
  it('has the password only when it is shared, and everything as it was typed', () => {
    const gym = { gymUuid: 'cellar', ssid: ' Cellar_Guest ' };
    const typed = { ...FORM, ssid: ' Cellar_Guest ', password: 'climb hard ' };
    expect(wifiFormInput('cellar', typed)).toEqual({ ...gym, passwordAccess: 'SHARED', password: 'climb hard ' });
    expect(wifiFormInput('cellar', { ...typed, sharesPassword: false })).toEqual({
      ...gym,
      passwordAccess: 'ASK_STAFF',
    });
    expect(wifiFormInput('cellar', { ...typed, sharesPassword: false, isOpen: true })).toEqual({
      ...gym,
      passwordAccess: 'OPEN',
    });
  });
});
