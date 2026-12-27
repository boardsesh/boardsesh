import { act } from '@testing-library/react';
import { useEffect, useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { native } from '../../video-post/__tests__/fake-native';

type Scrolled = { nativeEvent: { contentOffset: { y: number } } };
type ListProps = {
  ref?: Ref<{ scrollToOffset: (to: { offset: number; animated: boolean }) => void }>;
  data: readonly unknown[];
  keyExtractor: (item: unknown) => string;
  renderItem: (row: { item: unknown; index: number }) => ReactNode;
  initialScrollIndex: number;
  windowSize: number;
  scrollEnabled: boolean;
  onScroll: (event: Scrolled) => void;
  onScrollBeginDrag: () => void;
  onContentSizeChange: () => void;
};

/** The one list on the screen. */
let live: { props: ListProps; move: (to: number) => void } | null = null;
const slides: boolean[] = [];
/** How the phone is about being sent somewhere. */
const phone = { isSlow: false };

/** Pages as tall as the window, and only the ones nearby. */
function PageList(props: ListProps) {
  const { ref, data, keyExtractor, renderItem, initialScrollIndex, windowSize, onContentSizeChange } = props;
  const { height } = native.window;
  const [offset, setOffset] = useState(initialScrollIndex * height);
  const move = (to: number) => {
    setOffset(to);
    live?.props.onScroll({ nativeEvent: { contentOffset: { y: to } } });
  };
  useEffect(() => {
    live = { props, move };
  });
  useEffect(
    () => () => {
      live = null;
    },
    [],
  );
  useEffect(onContentSizeChange, [data.length, height, onContentSizeChange]);
  useImperativeHandle(ref, () => ({
    scrollToOffset: ({ offset: to, animated }) => {
      slides.push(animated);
      if (!phone.isSlow) {
        move(to);
      }
    },
  }));
  // As the real one counts: what is on the screen, and this much above and below it.
  const reach = ((windowSize - 1) / 2) * height;
  const isNear = (top: number) => top + height > offset - reach && top < offset + height + reach;
  return (
    <div data-testid="pages" data-offset={offset}>
      {data.map((item, index) =>
        isNear(index * height) ? (
          <section key={keyExtractor(item)} data-testid={`page ${index}`}>
            {renderItem({ item, index })}
          </section>
        ) : null,
      )}
    </div>
  );
}

type RowProps = Pick<ListProps, 'data' | 'keyExtractor' | 'renderItem'> & {
  horizontal: true;
  ListEmptyComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

/** `FlatList`: the pages of the player, or a row of cards in a sheet over it. */
export function List(props: ListProps | RowProps) {
  if (!('horizontal' in props)) {
    return <PageList {...props} />;
  }
  const { data, keyExtractor, renderItem, ListEmptyComponent, ListFooterComponent } = props;
  return (
    <div>
      {data.length === 0 ? ListEmptyComponent : null}
      {data.map((item, index) => (
        <div key={keyExtractor(item)}>{renderItem({ item, index })}</div>
      ))}
      {ListFooterComponent}
    </div>
  );
}

const settle = () => act(async () => {});
const drag = (pages: number) => {
  if (live?.props.scrollEnabled) {
    act(() => {
      live?.props.onScrollBeginDrag();
      live?.move(pages * native.window.height);
    });
  }
};

/** What a finger does to the pages. */
export const list = {
  /** To a page and the rest of it there. 0.4 is a bit short of halfway to the second one. */
  dragsTo: async (pages: number) => {
    drag(pages);
    await settle();
  },
  /** The list reports where it is by itself, as it does while a phone turns. */
  reports: (offset: number) => act(() => live?.move(offset)),
  phone,
  count: () => live?.props.data.length ?? 0,
  /** Whether it slid there, each time the app sent it somewhere. */
  slides,
};
