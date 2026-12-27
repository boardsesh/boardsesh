import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { MOVED } from './use-page-gestures';

/** Pulled down this far, or flung down this fast, the first page closes. The recap's player has the same. */
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;

export type PagerListHandle = {
  /** Goes to a page without a slide. */
  goTo: (index: number) => void;
};

type PagerListProps<Page> = {
  ref?: Ref<PagerListHandle>;
  pages: readonly Page[];
  keyOf: (page: Page) => string;
  renderPage: (page: Page, index: number) => ReactNode;
  active: number;
  /** The page that is mostly on the screen is another one, also halfway through a swipe. */
  onActive: (index: number) => void;
  /** Nothing moves while a page is busy. */
  isLocked: boolean;
  /** Pulled down on the first page. */
  onPullDown: () => void;
};

/**
 * Pages as tall as the screen, one under the other. What is on them is up to `renderPage`.
 *
 * `swipe` is the referee: once a finger went `MOVED` points up or down it takes the touch from the tap, the hold
 * and the sideways drag on the page under it. They take it from `swipe` when they are first. Without it, a slow
 * swipe on Android would turn into a hold halfway, and leave the list between two pages.
 */
export function PagerList<Page>({
  ref,
  pages,
  keyOf,
  renderPage,
  active,
  onActive,
  isLocked,
  onPullDown,
}: PagerListProps<Page>) {
  const { width, height } = useWindowDimensions();
  const list = useRef<FlatList<Page>>(null);
  const [opensAt] = useState(active);
  const offset = useSharedValue(active * height);
  /** Where the list was sent, until it is there. What it reports on the way is not a swipe. */
  const sentTo = useRef<number | null>(active > 0 ? active * height : null);
  const latest = useRef({ active, onActive, count: pages.length });
  latest.current = { active, onActive, count: pages.length };

  /** The page that `onActive` was last told about. */
  const told = useRef(active);

  const send = useCallback((to: number) => {
    sentTo.current = to;
    list.current?.scrollToOffset({ offset: to, animated: false });
  }, []);
  // Whoever has the pages can go to another one too, as after an answer, or put pages before this one.
  useLayoutEffect(() => {
    if (told.current !== active) {
      told.current = active;
      send(active * height);
    }
  }, [active, height, send]);
  // Another height, as after turning the phone or opening it, puts every page somewhere else. And a list that
  // is locked while it slides would stay between two pages.
  const before = useRef({ height, isLocked });
  useEffect(() => {
    const last = before.current;
    before.current = { height, isLocked };
    if (last.height !== height || (isLocked && !last.isLocked)) {
      send(latest.current.active * height);
    }
  }, [height, isLocked, send]);
  useImperativeHandle(
    ref,
    () => ({
      goTo: (index) => {
        send(index * height);
        told.current = index;
        latest.current.onActive(index);
      },
    }),
    [height, send],
  );

  const onScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { y } = nativeEvent.contentOffset;
      offset.value = y;
      if (sentTo.current !== null) {
        if (Math.abs(y - sentTo.current) < 1) {
          sentTo.current = null;
        }
        return;
      }
      const { count, active: was, onActive: turn } = latest.current;
      const index = Math.min(count - 1, Math.max(0, Math.round(y / height)));
      if (index !== was) {
        told.current = index;
        turn(index);
      }
    },
    [height, offset],
  );
  const onGrab = useCallback(() => {
    sentTo.current = null;
  }, []);
  // A list that was sent past its old end stops there. Now there is room.
  const onGrown = useCallback(() => {
    if (sentTo.current !== null) {
      send(sentTo.current);
    }
  }, [send]);

  const startedAtTop = useSharedValue(false);
  const { swipe, scroll } = useMemo(() => {
    const scrolls = Gesture.Native().disallowInterruption(true);
    const swipes = Gesture.Pan()
      .enabled(!isLocked)
      .activeOffsetY([-MOVED, MOVED])
      .failOffsetX([-MOVED, MOVED])
      .simultaneousWithExternalGesture(scrolls)
      .onStart(() => {
        startedAtTop.value = offset.value <= 1;
      })
      .onEnd(({ translationY, velocityY }, isWhole) => {
        // A finger that went up and is flung back down only puts the page back.
        const isPulled = startedAtTop.value && offset.value <= 1 && translationY > MOVED;
        if (isWhole && isPulled && (translationY > CLOSE_DISTANCE || velocityY > CLOSE_VELOCITY)) {
          runOnJS(onPullDown)();
        }
      });
    return { swipe: swipes, scroll: scrolls };
  }, [isLocked, offset, startedAtTop, onPullDown]);

  const placeOf = useCallback(
    (_pages: unknown, index: number) => ({ length: height, offset: height * index, index }),
    [height],
  );
  const renderItem = useCallback(
    ({ item, index }: { item: Page; index: number }) => (
      <View
        style={{ width, height }}
        accessibilityElementsHidden={index !== active}
        importantForAccessibility={index === active ? 'auto' : 'no-hide-descendants'}
      >
        {renderPage(item, index)}
      </View>
    ),
    [width, height, active, renderPage],
  );
  return (
    <GestureDetector gesture={swipe}>
      <View style={styles.fill}>
        <GestureDetector gesture={scroll}>
          <FlatList
            ref={list}
            style={{ width, height }}
            data={pages}
            keyExtractor={keyOf}
            renderItem={renderItem}
            getItemLayout={placeOf}
            initialScrollIndex={opensAt}
            onScroll={onScroll}
            onScrollBeginDrag={onGrab}
            onContentSizeChange={onGrown}
            scrollEventThrottle={16}
            scrollEnabled={!isLocked}
            pagingEnabled
            // Each page keeps the edges of the screen free by itself.
            contentInsetAdjustmentBehavior="never"
            scrollsToTop={false}
            showsVerticalScrollIndicator={false}
            // The page and one on each side. Android would take the others out of the screen while their video plays.
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={1}
            removeClippedSubviews={false}
          />
        </GestureDetector>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
