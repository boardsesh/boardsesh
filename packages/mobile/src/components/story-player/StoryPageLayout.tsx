import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { spacing } from '../../theme/tokens';

// Every story page on one grid, so pages share their margins and rhythm: the
// heading starts 24pt under the progress bar on the bar's 16pt margins, the
// picture takes the room left in the middle, and an optional caption sits at the
// foot. A page never floats a lone block in the middle of the screen.

export type StoryPageLayoutProps = {
  /** The eyebrow and the page's sentence, top-aligned. */
  heading?: ReactNode;
  /** The page's picture: a calendar, bars, board art. Sized from `useStorySlot`. */
  children?: ReactNode;
  /** A line at the foot of the page: the busiest day, the flashes. */
  caption?: ReactNode;
  /**
   * Where the picture sits in the middle: `center` (a calendar, a pyramid), `end` (a title
   * page whose number sits low, nearer the thumb), or `start`.
   */
  focusAlign?: 'start' | 'center' | 'end';
};

const FOCUS_ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end' } as const;

export function StoryPageLayout({ heading, children, caption, focusAlign = 'center' }: StoryPageLayoutProps) {
  return (
    <View style={styles.page}>
      {heading ? <View style={styles.heading}>{heading}</View> : null}
      <View style={[styles.focus, { justifyContent: FOCUS_ALIGN[focusAlign] }]}>{children}</View>
      {caption ? <View style={styles.caption}>{caption}</View> : null}
    </View>
  );
}

/**
 * The size of the slot a picture is drawn in, measured once it lays out: the picture
 * shrinks to fit the words around it at large text sizes instead of pushing them off.
 */
export function useStorySlot(): [{ width: number; height: number }, (event: LayoutChangeEvent) => void] {
  const [slot, setSlot] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSlot((previous) =>
      previous.width === Math.round(width) && previous.height === Math.round(height)
        ? previous
        : { width: Math.round(width), height: Math.round(height) },
    );
  }, []);
  return [slot, onLayout];
}

export const storyPageStyles = StyleSheet.create({
  /** A picture that takes the middle's room and lays out to measure it. */
  slot: { flex: 1, minHeight: 0, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
});

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: spacing[4], paddingTop: spacing[6], paddingBottom: spacing[4] },
  heading: { gap: spacing[1] },
  focus: { flex: 1, minHeight: 0, marginTop: spacing[6] },
  caption: { gap: spacing[1], marginTop: spacing[6] },
});
