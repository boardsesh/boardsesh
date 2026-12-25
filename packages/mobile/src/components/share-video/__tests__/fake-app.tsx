import { act } from '@testing-library/react';
import { useEffect, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import type { WhichClimbItem } from '../../../lib/share-video/which-climb-list';

const listeners = new Set<() => void>();
let isFocused = true;

/** Another screen comes on top, or goes away again. */
export const setFocused = (next: boolean) =>
  act(() => {
    isFocused = next;
    listeners.forEach((listener) => listener());
  });
export const resetFocus = () => {
  isFocused = true;
};
const useIsFocused = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isFocused,
  );

/** Stands in for what the screen takes from `expo-router`. */
export const expoRouter = {
  useIsFocused,
  useFocusEffect: (effect: () => void) => {
    const focused = useIsFocused();
    useEffect(() => (focused ? effect() : undefined), [focused, effect]);
  },
};

type ButtonProps = { title: string; onPress: () => void };
type EmptyStateProps = { title: string; body?: string; actions?: ReactNode };
type SearchFieldProps = { value: string; placeholder: string; onChangeText: (text: string) => void };
type ListProps = {
  data: readonly WhichClimbItem[];
  renderItem: (row: { item: WhichClimbItem }) => ReactElement;
  keyExtractor: (item: WhichClimbItem) => string;
  onEndReached: () => void;
  ListEmptyComponent: ReactElement;
  ListFooterComponent: ReactElement | null;
};

/** The app's own controls that posting a video has no use for, as plain ones with their words in them. */
export const controls = {
  Button: { Button: ({ title, onPress }: ButtonProps) => <button onClick={onPress}>{title}</button> },
  EmptyState: {
    EmptyState: ({ title, body, actions }: EmptyStateProps) => (
      <section>
        <h1>{title}</h1>
        <p>{body}</p>
        {actions}
      </section>
    ),
  },
  SearchField: {
    SearchField: ({ value, placeholder, onChangeText }: SearchFieldProps) => (
      <input aria-label={placeholder} value={value} onChange={({ target }) => onChangeText(target.value)} />
    ),
  },
  SectionHeader: { SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2> },
  FlashList: {
    FlashList: ({ data, renderItem, keyExtractor, ...list }: ListProps) => (
      <div data-testid="list">
        {data.length === 0 ? list.ListEmptyComponent : null}
        {data.map((item) => (
          <div key={keyExtractor(item)}>{renderItem({ item })}</div>
        ))}
        {list.ListFooterComponent}
        <button onClick={list.onEndReached}>the end of the list</button>
      </div>
    ),
  },
};
