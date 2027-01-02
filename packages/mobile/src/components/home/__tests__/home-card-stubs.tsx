import { Fragment, type ReactElement } from 'react';
import type { HomeCardProps } from '../cards/home-card-props';

type StubProps = HomeCardProps & {
  grade?: string | null;
  angle?: string | null;
  line?: string;
  tries?: string;
  lastTried?: string;
  isOpenable?: boolean;
};

/** A card without its art: a button, or plain text when it opens nothing, with the words it prints. */
function cardStub(kind: string) {
  return function CardStub({ climb, accessibilityLabel, position, onOpen, testID, ...printed }: StubProps) {
    const { grade, angle, line, tries, lastTried, isOpenable = true } = printed;
    const shared = { 'data-testid': testID, 'data-card': kind, 'aria-label': accessibilityLabel };
    const words = [climb.name, grade, angle, line, tries, lastTried].filter(Boolean).join(' | ');
    return isOpenable ? (
      <button {...shared} onClick={() => onOpen(position)}>
        {words}
      </button>
    ) : (
      <div {...shared}>{words}</div>
    );
  };
}

export const ClimbPoster = cardStub('poster');
export const ClimbTile = cardStub('tile');
export const GradeCoverCard = cardStub('grade-cover');
export const ProjectCard = cardStub('project');
export const SmallCoverCard = cardStub('small-cover');

/** Every card at once: the real shelf draws only what is near the screen. */
export function HomeCardShelf<Item>({
  items,
  keyOf,
  renderCard,
  rows = 1,
}: {
  items: readonly Item[];
  keyOf: (item: Item) => string;
  renderCard: (item: Item, position: number) => ReactElement;
  rows?: 1 | 2;
}) {
  return (
    <div data-rows={rows}>
      {items.map((item, position) => (
        <Fragment key={keyOf(item)}>{renderCard(item, position)}</Fragment>
      ))}
    </div>
  );
}
