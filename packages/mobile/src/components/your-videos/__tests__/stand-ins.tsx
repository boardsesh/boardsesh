// What the bar, the list and the buttons of the library are made of, as plain elements a test can press.
import type { ReactNode } from 'react';
import type { AppMenuAction } from '../../AppMenu.types';
import type { RowOfVideo } from '../CloudVideoRow';

type Action = { label: string; onPress: () => void };
type Bar = {
  title: string;
  subtitle?: string;
  leading: { onPress: () => void };
  trailing?: Action;
  trailingAccessory?: ReactNode;
};
type Menu = { actions: AppMenuAction[]; onSelectIndex: (index: number) => void };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent: ReactNode;
  ListFooterComponent: ReactNode;
};

export const ChromeIconButton = ({
  accessibilityLabel,
  onPress,
}: {
  accessibilityLabel: string;
  onPress: () => void;
}) => <button onClick={onPress}>{accessibilityLabel}</button>;

export const TextAction = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <button onClick={onPress}>{label}</button>
);

export const Button = ({ title, onPress }: { title: string; onPress: () => void }) => (
  <button onClick={onPress}>{title}</button>
);

export const AppMenu = ({ actions, onSelectIndex }: Menu) =>
  actions.map(({ label, disabled }, index) => (
    <button key={label} disabled={disabled} onClick={() => onSelectIndex(index)}>
      {label}
    </button>
  ));

export const SheetTopBar = ({ title, subtitle, leading, trailing, trailingAccessory }: Bar) => (
  <header>
    <h1>{title}</h1>
    {subtitle ? <h3>{subtitle}</h3> : null}
    <button onClick={leading.onPress}>leading</button>
    {trailingAccessory}
    {trailing ? <button onClick={trailing.onPress}>{trailing.label}</button> : null}
  </header>
);

export const EmptyState = ({ title, actions }: { title: string; actions?: ReactNode }) => (
  <>
    <p>{title}</p>
    {actions}
  </>
);

export const FlashList = ({
  data,
  renderItem,
  keyExtractor,
  ListHeaderComponent,
  ListEmptyComponent,
  ListFooterComponent,
}: List) => (
  <>
    {ListHeaderComponent}
    {data.length > 0
      ? data.map((item) => <div key={keyExtractor(item)}>{renderItem({ item })}</div>)
      : ListEmptyComponent}
    {ListFooterComponent}
  </>
);

export const InsetGroupedCell = ({ children }: { children?: ReactNode }) => <>{children}</>;
export const ReadableColumn = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
export const insetGroupedPosition = () => 'only';

type Row = { onOpen: (() => void) | null };
export const PostingRow = ({ onOpen }: Row) => (
  <button disabled={!onOpen} onClick={onOpen ?? undefined}>
    posting
  </button>
);
export const ToSortRow = ({ count, onOpen }: Row & { count: number }) => (
  <button disabled={!onOpen} onClick={onOpen ?? undefined}>{`${count} to sort`}</button>
);

export const ArtRow = ({ title, onPress }: { title: string; onPress?: () => void }) => (
  <button disabled={!onPress} onClick={onPress}>
    {title}
  </button>
);

export const LibraryCloudLine = ({ query, loaded }: { query: object; loaded: readonly { id: string }[] }) => (
  <p>{`cloud line ${JSON.stringify(query)} ${loaded.map(({ id }) => id).join(' ')}`}</p>
);

export const CloudVideoRow = ({ video: { id }, hasClimb, isSelected, onOpen, onSelect }: RowOfVideo) => (
  <>
    <button onClick={() => onSelect(id)}>{id}</button>
    <button onClick={() => onOpen(id)}>{`watch ${id}`}</button>
    {hasClimb ? <p>{`names the climb of ${id}`}</p> : null}
    {isSelected ? <p>{`ticked ${id}`}</p> : null}
  </>
);
