// The Climb later bookmark for tests of the rows and cards that carry it: a
// button that shows what the host asked for. The real one, down to the store,
// has its own tests (`climb-later/__tests__`), with the rows' layout among them.
import type { ComponentProps } from 'react';
import type {
  ClimbLaterCardBookmark as CardBookmark,
  RowBookmarkOptions,
} from '../src/components/climb-later/ClimbLaterBookmark';

const stub = (props: Record<string, unknown>) => <button data-testid="bookmark" data-props={JSON.stringify(props)} />;

export const useRowBookmark = (options: RowBookmarkOptions) =>
  options.isOffered === false ? undefined : stub(options);
export const ClimbLaterCardBookmark = (props: ComponentProps<typeof CardBookmark>) => stub(props);

/** What a host passed to a stubbed bookmark. */
export const bookmarkProps = (bookmark: Element): Record<string, unknown> =>
  JSON.parse(bookmark.getAttribute('data-props') ?? '{}') as Record<string, unknown>;
