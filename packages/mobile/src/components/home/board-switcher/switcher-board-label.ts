import type { SwitcherBoard } from './home-switcher-boards';

/** All of a board's words in full, whatever had to be cut on screen. Which one is current is the row's selected state. */
export function switcherBoardLabel({ name, place, angle }: SwitcherBoard): string {
  return [name, [place, angle].filter(Boolean).join(' · ')].filter(Boolean).join(', ');
}
