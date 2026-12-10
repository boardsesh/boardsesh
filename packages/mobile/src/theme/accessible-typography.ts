import type { TextStyle } from 'react-native';

/** Bold Text raises the resolved weight one step, including explicit style overrides. */
export function boldTextWeight(weight: TextStyle['fontWeight'] = '400'): TextStyle['fontWeight'] {
  const resolveNumeric = () => {
    if (weight === 'normal') {
      return 400 as const;
    }
    if (weight === 'bold') {
      return 700 as const;
    }
    return Number(weight);
  };
  const numeric = resolveNumeric();
  const heavier = Number.isFinite(numeric) ? Math.min(900, numeric + 100) : 500;
  return String(heavier) as TextStyle['fontWeight'];
}
