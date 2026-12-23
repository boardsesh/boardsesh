import {
  COPY_SEPARATOR,
  renderCopy,
  renderSegments,
  type BoardLine,
  type GymRowModel,
  type Translate,
} from '@boardsesh/gym-finder';
import type { FinderRowViewProps } from './finder-row';

/** "Kilter Original 12×12 · adjustable", "Tension · setup not confirmed". */
export function boardLineText(line: BoardLine, translate: Translate): string {
  return [line.label, ...line.qualifiers.map((qualifier) => renderCopy(qualifier, translate))].join(COPY_SEPARATOR);
}

/** A shared row model as the row view's props: the same row as the app's (verdict §3). */
export function rowViewProps(model: GymRowModel, translate: Translate): FinderRowViewProps {
  const lines = model.boardLines.map((line) => boardLineText(line, translate));
  if (model.moreBoards) {
    lines.push(renderCopy(model.moreBoards, translate));
  }
  const footer = renderSegments(model.footer, translate);
  return {
    href: `/gym/${model.key}`,
    name: model.name,
    letters: model.letters,
    family: model.family,
    logoUrl: model.logoUrl,
    distance: model.distance ? renderCopy(model.distance, translate) : null,
    lines,
    footer: footer || null,
  };
}

/** A plain left click, which the finder handles in place; anything else is the browser's. */
export function isPlainClick(event: React.MouseEvent): boolean {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
}
