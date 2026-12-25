import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { visibleSectionIds } from '../../lib/section-layout';
import { isRailHidden, type OfferedRailButtons, type RailButtonId, type RailLayout } from '../../lib/video-rail';
import { iconMap } from '../icon-map';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { PageParts } from './FeedPage';
import { VideoRail, type RailButton, type RailPicture } from './VideoRail';

/** What this video has for the rail. Null is what it can't have, and that stays away whatever they chose. */
export type RailButtons = Record<Exclude<RailButtonId, 'climb'>, RailButton | null> & {
  /** `RailClimb`. */
  climb: ReactNode;
};

export const compareButton = (onPress: () => void, t: TFunction<'video'>): RailButton => ({
  key: 'compare',
  icon: 'compare',
  label: t('compare.title'),
  onPress,
});

/** A hidden button as a row in ⋯, in the words a screen reader gets, so a like can be taken back there too. */
const asMenuRow = ({
  icon,
  label,
  count,
  spoken,
  menuLabel,
  selected,
  onPress,
  onMenuPress,
}: RailButton): CompareMenuAction => ({
  label: menuLabel ?? (count || selected ? (spoken ?? label) : label),
  systemIcon: iconMap[icon].ios,
  onSelect: onMenuPress ?? onPress,
});

/**
 * The rail in the climber's own order, and ⋯ with what they hid on top. The climb gets no row there: its name on
 * the video opens the same sheet, and is there whenever the picture could be.
 */
export function railParts(
  layout: RailLayout,
  offered: OfferedRailButtons,
  buttons: RailButtons,
  menu: CompareMenuAction[],
): Pick<PageParts, 'rail' | 'menu' | 'isRailHidden'> {
  const onRail: Record<RailButtonId, RailButton | RailPicture | null> = {
    ...buttons,
    climb: buttons.climb ? { key: 'climb', picture: buttons.climb } : null,
  };
  const shown = visibleSectionIds(layout).flatMap((id) => onRail[id] ?? []);
  const hidden = layout.order.flatMap((id) => (layout.visible[id] || id === 'climb' ? [] : (buttons[id] ?? [])));
  return {
    rail: <VideoRail buttons={shown} />,
    menu:
      hidden.length === 0
        ? menu
        : [
            ...hidden.map(asMenuRow),
            ...menu.map((action, index) => (index === 0 ? { ...action, dividerBefore: true } : action)),
          ],
    isRailHidden: isRailHidden(layout, offered),
  };
}
