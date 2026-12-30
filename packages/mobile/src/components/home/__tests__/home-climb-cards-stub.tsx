import type { HomeClimbCard } from '../HomeClimbCards';

/** A Home shelf of climbs without its art or its list: a button a card, with what it says. */
export function HomeClimbCards({
  cards,
  size,
  onOpen,
}: {
  cards: readonly HomeClimbCard[];
  size: string;
  onOpen: (position: number) => void;
}) {
  return cards.map((card, position) => (
    <button
      key={card.key}
      data-testid={card.testID}
      data-size={size}
      aria-label={card.accessibilityLabel}
      onClick={() => onOpen(position)}
    >
      {[card.name, card.grade, card.meta, ...(card.detail ?? [])].filter(Boolean).join(' | ')}
    </button>
  ));
}
