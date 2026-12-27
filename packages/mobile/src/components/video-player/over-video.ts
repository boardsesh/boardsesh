import { StyleSheet } from 'react-native';

/** White on it is 4.9:1 on a white wall. */
const DARK = 'rgba(20, 20, 20, 0.6)';

export const overVideo = StyleSheet.create({
  /** Words on footage: a wall can be white. */
  words: {
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowRadius: 5,
    textShadowOffset: { width: 0, height: 0 },
  },
  /** Behind a glyph that is always there. */
  circle: { backgroundColor: DARK },
  /** Behind words, or several glyphs in a row. */
  capsule: { backgroundColor: DARK, flexDirection: 'row', alignItems: 'center' },
  /** The same with one line of words that nobody can press. */
  pill: {
    backgroundColor: DARK,
    minHeight: 32,
    borderRadius: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
