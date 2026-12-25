import {
  isSameSectionLayout,
  sanitiseSectionLayout,
  unknownSectionVisibility,
  withUnknownSectionsKept,
  type SectionLayoutRecord,
  type SectionLayoutSpec,
} from './section-layout';

// Favourites became Climb later (#6002): the player and the MiniPlayer have a
// bookmark where they had a heart. A bar a climber set up before that is stored
// with the heart in it, under an older settings key. These read such a record for
// the new key and never write the old one.

type StoredButtons = { order: readonly string[]; visible: Readonly<Record<string, boolean>> };

/**
 * An older record, read by the rules of the release that wrote it (`spec`), with the
 * buttons it held that release did not know. Null when there is nothing to carry
 * over: no record, not one of ours, or the defaults of that time.
 */
export function readOlderButtons<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  stored: unknown,
): StoredButtons | null {
  if (typeof stored !== 'object' || stored === null || !('version' in stored) || stored.version !== 1) {
    return null;
  }
  const record = stored as { order?: unknown; visible?: unknown };
  const buttons = sanitiseSectionLayout(spec, record);
  const order = withUnknownSectionsKept(spec, buttons.order, record.order);
  const unknownVisible = unknownSectionVisibility(spec, record.visible);
  const keepsUnknown = order.length > buttons.order.length || Object.keys(unknownVisible).length > 0;
  if (!keepsUnknown && isSameSectionLayout(buttons, spec.defaults)) {
    return null;
  }
  return { order, visible: { ...unknownVisible, ...buttons.visible } };
}

/**
 * The bookmark in the heart's place, on or off as the heart was. A bar that held
 * both keeps one, in the place of the first that is on. With both off it is the
 * heart's place: the climber may never have seen the other.
 */
export function withBookmarkForHeart({ order, visible }: StoredButtons): StoredButtons {
  const isEither = (buttonId: string) => buttonId === 'favorite' || buttonId === 'climbLater';
  const kept = order.find((buttonId) => isEither(buttonId) && visible[buttonId]) ?? 'favorite';
  const { favorite: _favorite, ...others } = visible;
  return {
    order: order
      .filter((buttonId) => buttonId === kept || !isEither(buttonId))
      .map((buttonId) => (buttonId === kept ? 'climbLater' : buttonId)),
    visible: { ...others, climbLater: visible[kept] === true },
  };
}

/** What to store under the new key: null on today's defaults, so a later release's defaults still arrive. */
export function toButtonsRecord<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  { order, visible }: StoredButtons,
): SectionLayoutRecord | null {
  const buttons = sanitiseSectionLayout(spec, { order, visible });
  const wholeOrder = withUnknownSectionsKept(spec, buttons.order, order);
  const keepsUnknown =
    wholeOrder.length > buttons.order.length || Object.keys(unknownSectionVisibility(spec, visible)).length > 0;
  return !keepsUnknown && isSameSectionLayout(buttons, spec.defaults)
    ? null
    : { version: 1, order: wholeOrder, visible };
}
