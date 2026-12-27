import {
  useEffect,
  useImperativeHandle,
  useRef,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import type { RadioOption } from '../../RadioGroup';

type SheetProps = {
  visible: boolean;
  header?: ReactNode;
  children?: ReactNode;
  onPresented?: () => void;
  onFullyDismissed?: () => void;
  onDisplaced?: () => void;
};

/** For a sheet that takes its time to go. Null again before every test of private attempts. */
export const sheetExit = { waits: null as Promise<void> | null };

/** A sheet that is up at once, and gone at once unless `sheetExit` holds it. Another one can push it away. */
function ModalSheet({ visible, header, children, onPresented, onFullyDismissed, onDisplaced }: SheetProps) {
  const callbacks = useRef({ onPresented, onFullyDismissed });
  callbacks.current = { onPresented, onFullyDismissed };
  const wasUp = useRef(false);
  useEffect(() => {
    if (visible) {
      wasUp.current = true;
      callbacks.current.onPresented?.();
    } else if (wasUp.current) {
      const isGone = () => callbacks.current.onFullyDismissed?.();
      if (sheetExit.waits) {
        void sheetExit.waits.then(isGone);
      } else {
        isGone();
      }
    }
  }, [visible]);
  return visible ? (
    <div role="dialog">
      {header}
      {children}
      <button onClick={onDisplaced}>another sheet opens</button>
    </div>
  ) : null;
}

type RadioProps = { options: readonly RadioOption<string>[]; value: string | null; onChange: (next: string) => void };
type SwitchProps = { label: string; value: boolean; disabled?: boolean; onValueChange: (next: boolean) => void };
type FieldProps = {
  value: string;
  placeholder: string;
  accessibilityLabel: string;
  editable?: boolean;
  onChangeText: (next: string) => void;
};
type RowProps = { title: string; subtitle?: string; leading?: ReactNode; trailing?: ReactNode };
type ListProps = {
  ref?: Ref<{ scrollToIndex: (to: { index: number }) => Promise<void> }>;
  onScrollBeginDrag?: () => void;
  data: readonly unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  onEndReached?: () => void;
} & Record<
  'ListHeaderComponent' | 'ListFooterComponent' | 'ListEmptyComponent' | 'refreshControl',
  ReactElement | null
>;

/** The key of every row that a list was sent to. It refuses as often as `refusals` says, as one that has just appeared. */
export const scrolledTo: string[] = [];
export const scrolling = { refusals: 0 };

/** What the sheets and the lists of #9077 are made of, as plain controls. */
export const sheets = {
  ModalSheet: { ModalSheet },
  RadioGroup: {
    RadioGroup: ({ options, value, onChange }: RadioProps) =>
      options.map(({ value: each, label, description, disabled }) => (
        <button
          key={each}
          role="radio"
          title={description}
          aria-checked={each === value}
          disabled={disabled}
          onClick={() => onChange(each)}
        >
          {label}
        </button>
      )),
  },
  SwitchRow: {
    SwitchRow: ({ label, value, disabled, onValueChange }: SwitchProps) => (
      <button role="switch" aria-checked={value} disabled={disabled} onClick={() => onValueChange(!value)}>
        {label}
      </button>
    ),
  },
  tick: {
    TickNoteField: ({ value, placeholder, accessibilityLabel, editable = true, onChangeText }: FieldProps) => (
      <textarea
        aria-label={accessibilityLabel}
        placeholder={placeholder}
        value={value}
        disabled={!editable}
        onChange={(event) => onChangeText(event.target.value)}
      />
    ),
  },
  ListRow: {
    ListRow: ({ title, subtitle, leading, trailing }: RowProps) => (
      <li>
        {leading}
        {title}
        {subtitle}
        {trailing}
      </li>
    ),
  },
  EmptyState: {
    EmptyState: ({ title, body, actions }: { title: string; body?: string; actions?: ReactNode }) => (
      <section>
        <h3>{title}</h3>
        {body}
        {actions}
      </section>
    ),
  },
  FlashList: {
    FlashList: ({
      ref,
      onScrollBeginDrag,
      data,
      renderItem,
      keyExtractor,
      onEndReached,
      ListHeaderComponent,
      ListFooterComponent,
      ListEmptyComponent,
      refreshControl,
    }: ListProps) => {
      useImperativeHandle(ref, () => ({
        scrollToIndex: async ({ index }) => {
          if (scrolling.refusals > 0) {
            scrolling.refusals -= 1;
            throw new Error('not measured yet');
          }
          scrolledTo.push(keyExtractor(data[index]));
        },
      }));
      return (
        <div onTouchMove={onScrollBeginDrag}>
          {refreshControl}
          {ListHeaderComponent}
          {data.length === 0 ? ListEmptyComponent : null}
          <ul>
            {data.map((item) => (
              <li key={keyExtractor(item)}>{renderItem({ item })}</li>
            ))}
          </ul>
          {ListFooterComponent}
          {onEndReached ? <button onClick={onEndReached}>scroll to the end</button> : null}
        </div>
      );
    },
  },
  AppMenu: {
    AppMenu: ({ label, textAppearance, keepsOrder, actions, onSelectIndex }: MenuProps) => (
      <div role="group" aria-label={label} data-text={textAppearance} data-order={keepsOrder && 'kept'}>
        {actions.map(({ label: action, disabled }, index) => (
          <button key={action} disabled={disabled} onClick={() => onSelectIndex(index)}>
            {action}
          </button>
        ))}
      </div>
    ),
  },
  Button: {
    Button: ({ title, accessibilityLabel, disabled, loading, onPress }: ButtonProps) => (
      <button aria-label={accessibilityLabel} disabled={disabled || loading} onClick={onPress}>
        {title}
      </button>
    ),
  },
} satisfies Record<string, Record<string, ComponentType<never>>>;

type MenuProps = {
  label?: string;
  textAppearance?: string;
  keepsOrder?: boolean;
  actions: { label: string; disabled?: boolean }[];
  onSelectIndex: (index: number) => void;
};
type ButtonProps = {
  title: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
};
