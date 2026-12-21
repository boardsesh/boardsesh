import { describe, expect, it } from 'vitest';
import { KioskLayoutSchema, emptyKioskLayout, parseKioskLayoutLenient } from '../kiosk-config';
import { KIOSK_LAYOUT_VERSION } from '../constants';

const BOARD = '11111111-1111-4111-8111-111111111111';

describe('hideComps', () => {
  it('is off on a new kiosk, so comps show', () => {
    expect(emptyKioskLayout().hideComps).toBe(false);
  });

  it('defaults to false in the strict schema when omitted', () => {
    const layout = KioskLayoutSchema.parse({ version: KIOSK_LAYOUT_VERSION, boards: [] });
    expect(layout.hideComps).toBe(false);
  });

  it.each([true, false])('accepts an explicit %s', (hideComps) => {
    const layout = KioskLayoutSchema.parse({ version: KIOSK_LAYOUT_VERSION, boards: [], hideComps });
    expect(layout.hideComps).toBe(hideComps);
  });

  it.each([null, 'yes', 1])('rejects a non-boolean %j on write', (hideComps) => {
    expect(KioskLayoutSchema.safeParse({ version: KIOSK_LAYOUT_VERSION, boards: [], hideComps }).success).toBe(false);
  });

  // Stored layouts written before the field existed must keep showing comps.
  it.each<[string, unknown, boolean]>([
    ['missing', undefined, false],
    ['explicit false', false, false],
    ['explicit true', true, true],
    ['malformed string', 'true', false],
    ['malformed number', 1, false],
    ['null', null, false],
  ])('the lenient reader reads %s as %s', (_label, hideComps, expected) => {
    const stored: Record<string, unknown> = { version: KIOSK_LAYOUT_VERSION, boards: [{ boardUuid: BOARD }] };
    if (hideComps !== undefined) {
      stored.hideComps = hideComps;
    }
    const result = parseKioskLayoutLenient(stored);
    expect(result.layout.hideComps).toBe(expected);
    expect(result.droppedBoardCount).toBe(0);
    expect(KioskLayoutSchema.safeParse(result.layout).success).toBe(true);
  });

  it('reads an unknown future version as an empty layout with comps showing', () => {
    expect(parseKioskLayoutLenient({ version: 99, hideComps: true }).layout.hideComps).toBe(false);
  });
});
