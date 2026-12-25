import { StyleSheet } from 'react-native';

export const overVideo = StyleSheet.create({
  /** Words on footage: a wall can be white. */
  words: {
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 0 },
  },
  /** Behind a glyph that is always there. */
  circle: { backgroundColor: 'rgba(20, 20, 20, 0.45)' },
  /** Behind words above the dark fade. White on it is 5.7:1 over a white wall. */
  plate: { backgroundColor: 'rgba(20, 20, 20, 0.65)' },
});
