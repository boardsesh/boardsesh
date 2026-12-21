import { describe, expect, it } from 'vitest';
import { splitCompGrade } from '../comp-screen';

describe('splitCompGrade', () => {
  it.each([
    ['6a/V3', { primary: 'V3', secondary: '6a' }],
    ['7a+/V7', { primary: 'V7', secondary: '7a+' }],
    ['7c+/V10', { primary: 'V10', secondary: '7c+' }],
    ['V5', { primary: 'V5', secondary: null }],
    ['v4', { primary: 'V4', secondary: null }],
    ['6B+', { primary: '6B+', secondary: null }],
    ['  6a / V3  ', { primary: 'V3', secondary: '6a' }],
  ])('reads %s', (label, expected) => {
    expect(splitCompGrade(label)).toEqual(expected);
  });

  it.each([null, undefined, '', '   '])('has nothing to show for %j', (label) => {
    expect(splitCompGrade(label)).toBeNull();
  });
});
