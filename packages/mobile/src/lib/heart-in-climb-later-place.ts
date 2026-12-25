import type { SectionLayout } from './section-layout';

/**
 * Climb later took the heart's place on the player and the MiniPlayer (#6002).
 * Where there is no list to save to (signed out, or a server that does not know
 * it) the heart has the place back: a bar with neither would have a gap, or
 * other buttons moved up. A bar that shows the heart already stays as it is.
 *
 * For drawing only, never for storing: the climber's own switches do not change.
 */
export function withHeartInClimbLaterPlace<Id extends string>(
  layout: SectionLayout<Id | 'climbLater' | 'favorite'>,
): SectionLayout<Id | 'climbLater' | 'favorite'> {
  if (!layout.visible.climbLater || layout.visible.favorite) {
    return layout;
  }
  return {
    order: layout.order.map((buttonId) => {
      if (buttonId === 'climbLater') {
        return 'favorite';
      }
      return buttonId === 'favorite' ? 'climbLater' : buttonId;
    }),
    visible: { ...layout.visible, climbLater: false, favorite: true },
  };
}
