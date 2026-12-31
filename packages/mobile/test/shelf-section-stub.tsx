import type { ReactNode } from 'react';

export const SHELF_HEADER_CONTENT_GAP = 8;
export const SHELF_SECTION_GAP = 28;

/** A shelf's header and content, without the text and the action of the real one. */
export function ShelfSection({
  title,
  caption,
  action,
  trailing,
  testID,
  children,
}: {
  title: string;
  caption?: string;
  action?: { label: string; onPress: () => void; accessibilityLabel?: string; testID?: string };
  trailing?: ReactNode;
  testID?: string;
  children?: ReactNode;
}) {
  return (
    <section data-testid={testID} aria-label={title}>
      <h2 data-testid={`${testID}-caption`}>{caption}</h2>
      {action ? (
        <button onClick={action.onPress} aria-label={action.accessibilityLabel} data-testid={action.testID}>
          {action.label}
        </button>
      ) : null}
      {trailing}
      {children}
    </section>
  );
}
