import { describe, it, expect } from 'vitest';
import {
  defaultGradeDisplayFormatForLocale,
  getGradeColorWithOpacity,
  isLightColor,
  getGradeTextColor,
  getGradeTintColor,
  hexToHSL,
  formatGrade,
  formatGradeByDifficultyId,
  formatGradeBand,
  formatVGrade,
  formatFontGrade,
  softenColor,
  getSoftGradeColor,
  getSoftVGradeColor,
  getSoftFontGradeColor,
  getSoftGradeColorByFormat,
  DEFAULT_GRADE_DISPLAY_FORMAT,
  splitGradeLabel,
} from '../grade-display';

describe('getGradeColorWithOpacity', () => {
  it('returns an rgba string for a valid hex color', () => {
    expect(getGradeColorWithOpacity('#FF5722', 0.5)).toBe('rgba(255, 87, 34, 0.5)');
  });

  it('uses default opacity of 0.7', () => {
    expect(getGradeColorWithOpacity('#FF5722')).toBe('rgba(255, 87, 34, 0.7)');
  });

  it('returns a fallback rgba for undefined color', () => {
    expect(getGradeColorWithOpacity(undefined)).toBe('rgba(200, 200, 200, 0.7)');
  });

  it('handles hex without # prefix', () => {
    expect(getGradeColorWithOpacity('FF5722', 0.5)).toBe('rgba(255, 87, 34, 0.5)');
  });
});

describe('isLightColor', () => {
  it('returns true for white', () => {
    expect(isLightColor('#FFFFFF')).toBe(true);
  });

  it('returns false for black', () => {
    expect(isLightColor('#000000')).toBe(false);
  });

  it('returns true for a light yellow', () => {
    expect(isLightColor('#FFEB3B')).toBe(true);
  });

  it('returns false for a dark red', () => {
    expect(isLightColor('#B71C1C')).toBe(false);
  });
});

describe('getGradeTextColor', () => {
  it('returns white for a dark background', () => {
    expect(getGradeTextColor('#000000')).toBe('#FFFFFF');
  });

  it('returns black for a light background', () => {
    expect(getGradeTextColor('#FFFFFF')).toBe('#000000');
  });

  it('returns inherit for undefined input', () => {
    expect(getGradeTextColor(undefined)).toBe('inherit');
  });
});

describe('getGradeTintColor', () => {
  it('returns an hsl string for a valid difficulty', () => {
    const result = getGradeTintColor('6a/V3');
    expect(result).toBeDefined();
    expect(result).toMatch(/^hsl/);
  });

  it('returns undefined for null difficulty', () => {
    expect(getGradeTintColor(null)).toBeUndefined();
  });

  it('returns undefined for undefined difficulty', () => {
    expect(getGradeTintColor(undefined)).toBeUndefined();
  });

  it('returns a light variant when requested', () => {
    const result = getGradeTintColor('6a/V3', 'light');
    expect(result).toBeDefined();
    expect(result).toMatch(/^hsl\(/);
    expect(result).toContain('94%');
  });

  it('returns a session variant when requested', () => {
    const result = getGradeTintColor('6a/V3', 'session');
    expect(result).toBeDefined();
    expect(result).toMatch(/^hsl\(/);
    expect(result).toContain('82%');
  });

  it('returns dark mode variant with lower lightness', () => {
    const defaultResult = getGradeTintColor('6a/V3', 'default', true);
    expect(defaultResult).toBeDefined();
    expect(defaultResult).toMatch(/^hsla\(/);
  });

  it('returns dark mode light variant', () => {
    const result = getGradeTintColor('6a/V3', 'light', true);
    expect(result).toBeDefined();
    expect(result).toMatch(/^hsl\(/);
    expect(result).toContain('22%');
  });
});

describe('hexToHSL', () => {
  it('converts pure red correctly', () => {
    const result = hexToHSL('#FF0000');
    expect(result.h).toBe(0);
    expect(result.s).toBeCloseTo(1, 5);
    expect(result.l).toBeCloseTo(0.5, 5);
  });

  it('converts pure green correctly', () => {
    const result = hexToHSL('#00FF00');
    expect(result.h).toBe(120);
    expect(result.s).toBeCloseTo(1, 5);
    expect(result.l).toBeCloseTo(0.5, 5);
  });

  it('converts gray correctly', () => {
    const result = hexToHSL('#808080');
    expect(result.h).toBe(0);
    expect(result.s).toBe(0);
    expect(result.l).toBeCloseTo(0.502, 2);
  });

  it('converts pure blue correctly', () => {
    const result = hexToHSL('#0000FF');
    expect(result.h).toBe(240);
    expect(result.s).toBeCloseTo(1, 5);
    expect(result.l).toBeCloseTo(0.5, 5);
  });

  it('converts white correctly', () => {
    const result = hexToHSL('#FFFFFF');
    expect(result.h).toBe(0);
    expect(result.s).toBe(0);
    expect(result.l).toBeCloseTo(1, 5);
  });
});

describe('formatVGrade', () => {
  it('extracts the V part of a combined difficulty', () => {
    expect(formatVGrade('6a/V3')).toBe('V3');
    // The Font part has no "+" so no disambiguation suffix, regardless of mapping count.
    expect(formatVGrade('7b/V8')).toBe('V8');
  });

  it('adds "+" when the Font part has "+" AND V-grade has multiple Font mappings', () => {
    // V5 maps from both "6c" and "6c+" in BOULDER_GRADES → "+" is meaningful.
    expect(formatVGrade('6c+/V5')).toBe('V5+');
  });

  it('does not add "+" when V-grade has only one Font mapping', () => {
    // V7 only comes from "7a+" → no disambiguation needed.
    expect(formatVGrade('7a+/V7')).toBe('V7');
  });

  it('accepts a bare V label', () => {
    expect(formatVGrade('V10')).toBe('V10');
  });

  it('preserves a plus suffix on a bare V label', () => {
    expect(formatVGrade('V5+')).toBe('V5+');
  });

  it('returns null for missing / unparseable input', () => {
    expect(formatVGrade(null)).toBeNull();
    expect(formatVGrade(undefined)).toBeNull();
    expect(formatVGrade('')).toBeNull();
    expect(formatVGrade('not a grade')).toBeNull();
  });
});

describe('formatFontGrade', () => {
  it('uppercases the Font part of a combined difficulty', () => {
    expect(formatFontGrade('6a/V3')).toBe('6A');
    expect(formatFontGrade('7b+/V8')).toBe('7B+');
  });

  it('falls back to a standalone Font match', () => {
    expect(formatFontGrade('6a')).toBe('6A');
    expect(formatFontGrade('7b+')).toBe('7B+');
  });

  it('returns null for missing / unparseable input', () => {
    expect(formatFontGrade(null)).toBeNull();
    expect(formatFontGrade(undefined)).toBeNull();
    expect(formatFontGrade('')).toBeNull();
    expect(formatFontGrade('Vasdf')).toBeNull();
  });
});

describe('formatGrade', () => {
  it('routes to V or Font based on format', () => {
    expect(formatGrade('6c+/V5', 'v-grade')).toBe('V5+');
    expect(formatGrade('6c+/V5', 'font')).toBe('6C+');
    expect(formatGrade('6c+/V5', 'both')).toBe('V5+ / 6C+');
  });

  it('defaults to V via DEFAULT_GRADE_DISPLAY_FORMAT export', () => {
    expect(DEFAULT_GRADE_DISPLAY_FORMAT).toBe('v-grade');
    expect(formatGrade('6a/V3', DEFAULT_GRADE_DISPLAY_FORMAT)).toBe('V3');
  });

  it('returns null gracefully', () => {
    expect(formatGrade(null, 'v-grade')).toBeNull();
    expect(formatGrade(undefined, 'font')).toBeNull();
    expect(formatGrade(null, 'both')).toBeNull();
  });

  it('falls back to whichever scale can be parsed when formatting both', () => {
    expect(formatGrade('V10', 'both')).toBe('V10');
    expect(formatGrade('7b+', 'both')).toBe('7B+');
  });
});

describe('splitGradeLabel', () => {
  it('undoes the join a both-formats label made, so a cramped surface can stack it', () => {
    expect(splitGradeLabel(formatGrade('6c+/V5', 'both'))).toEqual(['V5+', '6C+']);
    expect(splitGradeLabel(formatGrade('8b/V13', 'both'))).toEqual(['V13', '8B']);
  });

  it('leaves a single-format label as one piece', () => {
    expect(splitGradeLabel('V5+')).toEqual(['V5+']);
    expect(splitGradeLabel('6C+')).toEqual(['6C+']);
  });

  it('has nothing to split when there is no label', () => {
    expect(splitGradeLabel(null)).toEqual([]);
    expect(splitGradeLabel(undefined)).toEqual([]);
    expect(splitGradeLabel('')).toEqual([]);
  });
});

describe('formatGradeByDifficultyId', () => {
  it('formats known difficulty ids in every display format', () => {
    expect(formatGradeByDifficultyId(21, 'v-grade')).toBe('V5+');
    expect(formatGradeByDifficultyId(21, 'font')).toBe('6C+');
    expect(formatGradeByDifficultyId(21, 'both')).toBe('V5+ / 6C+');
  });

  it('returns null for missing or unknown ids', () => {
    expect(formatGradeByDifficultyId(null, 'both')).toBeNull();
    expect(formatGradeByDifficultyId(undefined, 'both')).toBeNull();
    expect(formatGradeByDifficultyId(999, 'both')).toBeNull();
  });
});

describe('formatGradeBand', () => {
  it('joins the two ends in the chosen format', () => {
    expect(formatGradeBand(16, 20, 'v-grade')).toBe('V3–V5');
    expect(formatGradeBand(16, 20, 'font')).toBe('6A–6C');
  });

  it('draws the V format for both, which keeps the band short enough for a card', () => {
    expect(formatGradeBand(16, 20, 'both')).toBe('V3–V5');
  });

  it('collapses a band whose ends read the same into one label', () => {
    expect(formatGradeBand(18, 18, 'v-grade')).toBe('V4');
    // 4a and 4c are both V0.
    expect(formatGradeBand(10, 12, 'v-grade')).toBe('V0');
    expect(formatGradeBand(10, 12, 'font')).toBe('4A–4C');
  });

  it("uses the board's own scale", () => {
    // MoonBoard reads 6A as V2.
    expect(formatGradeBand(16, 16, 'v-grade', 'moonboard')).toBe('V2');
  });

  it('sets thin spaces round the dash when an end carries a "+"', () => {
    // 6a+ (17) is V3+ on Kilter.
    expect(formatGradeBand(17, 22, 'v-grade')).toBe('V3+ – V6');
    expect(formatGradeBand(16, 17, 'v-grade', 'kilter')).toBe('V3 – V3+');
    // Font grades carry "+" too.
    expect(formatGradeBand(17, 20, 'font')).toBe('6A+ – 6C');
    // No "+" at either end: no spaces.
    expect(formatGradeBand(16, 22, 'v-grade')).toBe('V3–V6');
    // MoonBoard's 6a+ is a plain V3.
    expect(formatGradeBand(17, 22, 'v-grade', 'moonboard')).not.toContain(' ');
  });

  it('falls back to the end that is on the scale, and to null when neither is', () => {
    expect(formatGradeBand(16, 999, 'v-grade')).toBe('V3');
    expect(formatGradeBand(null, 20, 'v-grade')).toBe('V5');
    expect(formatGradeBand(null, undefined, 'v-grade')).toBeNull();
  });
});

describe('softenColor', () => {
  it('returns a light-mode HSL with the source hue', () => {
    // #FF0000 is hue 0 (red).
    expect(softenColor('#FF0000', false)).toBe('hsl(0, 72%, 44%)');
  });

  it('returns a dark-mode HSL with higher lightness for contrast', () => {
    expect(softenColor('#FF0000', true)).toBe('hsl(0, 80%, 77%)');
  });

  it('treats the absence of darkMode as light-mode', () => {
    expect(softenColor('#FF0000')).toBe(softenColor('#FF0000', false));
  });
});

describe('getSoftGradeColor variants', () => {
  it('returns a softened color for a recognised V-grade', () => {
    const color = getSoftVGradeColor('V3');
    expect(color).toMatch(/^hsl\(\d+, 72%, 44%\)$/);
  });

  it('returns a softened color for a recognised Font grade', () => {
    const color = getSoftFontGradeColor('6a');
    expect(color).toMatch(/^hsl\(\d+, 72%, 44%\)$/);
  });

  it('returns undefined for unknown grades', () => {
    expect(getSoftVGradeColor('V99')).toBeUndefined();
    expect(getSoftFontGradeColor('9z')).toBeUndefined();
    expect(getSoftGradeColor(null)).toBeUndefined();
    expect(getSoftGradeColor(undefined)).toBeUndefined();
  });

  it('uses the V part when format is "v-grade"', () => {
    const byFormat = getSoftGradeColorByFormat('6a/V3', 'v-grade');
    const byV = getSoftVGradeColor('V3');
    expect(byFormat).toBe(byV);
  });

  it('uses the Font part when format is "font"', () => {
    const byFormat = getSoftGradeColorByFormat('6a/V3', 'font');
    const byFont = getSoftFontGradeColor('6A');
    expect(byFormat).toBe(byFont);
  });
});

describe('MoonBoard grade scale', () => {
  // Moon converts 6A to V2, so 6A+ is its only V3 and needs no "+".
  it('drops the "+" on 6a+/V3 for MoonBoard only', () => {
    expect(formatVGrade('6a+/V3', 'moonboard')).toBe('V3');
    expect(formatVGrade('6a+/V3', 'kilter')).toBe('V3+');
    expect(formatVGrade('6a+/V3')).toBe('V3+');
  });

  it('labels difficulty 16 as V2 on MoonBoard and V3 elsewhere', () => {
    expect(formatGradeByDifficultyId(16, 'v-grade', 'moonboard')).toBe('V2');
    expect(formatGradeByDifficultyId(16, 'both', 'moonboard')).toBe('V2 / 6A');
    expect(formatGradeByDifficultyId(16, 'v-grade', 'kilter')).toBe('V3');
    expect(formatGradeByDifficultyId(16, 'font', 'moonboard')).toBe('6A');
  });

  it('keeps the "+" where MoonBoard still has two Font grades per V grade', () => {
    expect(formatVGrade('6b+/V4', 'moonboard')).toBe('V4+');
  });
});

describe('defaultGradeDisplayFormatForLocale', () => {
  it('defaults Spanish, French, German and Italian to Font', () => {
    expect(defaultGradeDisplayFormatForLocale('es')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('fr')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('fr-CA')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('es_MX')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('ES')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('de')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('de-AT')).toBe('font');
    expect(defaultGradeDisplayFormatForLocale('it')).toBe('font');
  });

  it('defaults every other language to V', () => {
    expect(defaultGradeDisplayFormatForLocale('en-US')).toBe('v-grade');
    expect(defaultGradeDisplayFormatForLocale('en-GB')).toBe('v-grade');
    expect(defaultGradeDisplayFormatForLocale(undefined)).toBe('v-grade');
    expect(defaultGradeDisplayFormatForLocale('')).toBe('v-grade');
  });
});
