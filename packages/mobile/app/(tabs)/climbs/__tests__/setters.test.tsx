// @vitest-environment jsdom
vi.mock('../../../../src/components/AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../../src/hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../../../src/components/PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type SetterStat = { setterUsername: string; climbCount: number };

// Captured cleanup from the screen's useFocusEffect, so a test can simulate the
// screen losing focus (back / swipe-back) and assert the handoff fires.
const focus = vi.hoisted(() => ({ cleanup: null as null | (() => void) }));
// Mutable route params, so each test can vary the seeded selection.
const params = vi.hoisted(() => ({
  value: {
    boardName: 'kilter',
    layoutId: '1',
    sizeId: '10',
    setIds: '1,2',
    angle: '40',
    setters: undefined as string | undefined,
    handoffId: undefined as string | undefined,
    countInput: undefined as string | undefined,
  },
}));
const emitMock = vi.hoisted(() => vi.fn());
// goBack is the header Apply's pop.
const navMock = vi.hoisted(() => ({
  goBack: vi.fn(),
  push: vi.fn(),
  addListener: vi.fn((_event: string, handler: () => void) => {
    focus.cleanup = handler;
    return () => {};
  }),
}));
// The latest actions the screen handed its native header.
const headerActions = vi.hoisted(() => ({
  current: null as null | {
    trailing?: { label: string; onPress: () => void } | null;
    trailingAccessory?: unknown;
  },
}));
vi.mock('../../../../src/hooks/use-header-actions', () => ({
  useHeaderActions: (actions: typeof headerActions.current) => {
    headerActions.current = actions;
  },
}));
vi.mock('../../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 34 }),
}));
const followMock = vi.hoisted(() => vi.fn());
const authorQuery = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }));
vi.mock('../../../../src/providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../../src/lib/graphql/hooks/use-followed-authors', () => ({
  useFollowedAuthors: () => ({
    data: authorQuery.failed ? undefined : { setterUsernames: ['alice'], users: [] },
    setterNames: new Set(['alice']),
    isError: authorQuery.failed,
    refetch: authorQuery.refetch,
  }),
  useToggleAuthorFollow: () => ({ mutateAsync: followMock }),
}));
const setterStats = vi.hoisted(() => ({
  data: [
    { setterUsername: 'alice', climbCount: 5 },
    { setterUsername: 'bob', climbCount: 3 },
  ] as SetterStat[],
  following: [{ setterUsername: 'alice', climbCount: 5 }] as SetterStat[],
  inputs: [] as Record<string, unknown>[],
  failed: false,
  refetch: vi.fn(),
}));
// The count query: returns a count only while enabled, like the real hook, and
// records the input so tests can assert what the header action counts.
const countQuery = vi.hoisted(() => {
  const state = { count: 42 as number | undefined, isPlaceholderData: false };
  return {
    state,
    hook: vi.fn((_input: Record<string, unknown>, enabled: boolean) => ({
      data: enabled ? state.count : undefined,
      isPlaceholderData: enabled && state.isPlaceholderData,
    })),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options?.count != null ? `${key}:${options.count}` : key),
  }),
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => params.value,
  useNavigation: () => navMock,
  useRouter: () => navMock,
  // Run the effect immediately and stash its cleanup so the test can fire it.
  useFocusEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    focus.cleanup = typeof cleanup === 'function' ? cleanup : null;
  },
}));

vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListEmptyComponent,
  }: {
    data?: SetterStat[];
    renderItem: (info: { item: SetterStat }) => ReactNode;
    ListEmptyComponent?: ReactNode;
  }) => {
    if (!data || data.length === 0) {
      return createElement('div', { 'data-testid': 'setter-list' }, ListEmptyComponent ?? null);
    }
    return createElement(
      'div',
      { 'data-testid': 'setter-list' },
      data.map((item) => createElement('div', { key: item.setterUsername }, renderItem({ item }))),
    );
  },
}));

vi.mock('../../../../src/lib/graphql/hooks', () => ({
  useSetterStats: (input: Record<string, unknown>) => {
    setterStats.inputs.push(input);
    return {
      data: input.onlyFollowedAuthors ? setterStats.following : setterStats.data,
      isLoading: false,
      isError: setterStats.failed,
      refetch: setterStats.refetch,
    };
  },
  useSearchClimbsCount: countQuery.hook,
}));

vi.mock('../../../../src/lib/setter-filter-handoff', () => ({ emitSetterFilterSelection: emitMock }));

vi.mock('../../../../src/lib/haptics', () => ({ hapticSelection: vi.fn() }));

vi.mock('../../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: {
      background: '#fff',
      secondaryBackground: '#eee',
      label: '#000',
      secondaryLabel: '#666',
      separator: '#ccc',
    },
    brandColors: { primary: '#6D28D9' },
  }),
}));

vi.mock('../../../../src/theme/typography', () => ({ textStyles: { callout: { fontSize: 16 } } }));
vi.mock('../../../../src/theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 },
  borderRadius: { lg: 12 },
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    disabled,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    disabled?: boolean;
  }) => {
    const renderedChildren = typeof children === 'function' ? children({ pressed: false }) : children;
    return createElement(
      'button',
      { onClick: onPress, disabled, 'aria-label': accessibilityLabel, 'data-role': accessibilityRole },
      renderedChildren,
    );
  },
  TextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
  }) =>
    createElement('input', {
      value,
      placeholder,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
}));

vi.mock('../../../../src/components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
}));
vi.mock('../../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../../../src/components/SegmentedControl', () => ({
  SegmentedControl: ({
    options,
    selectedKey,
    onSelect,
  }: {
    options: { key: string; label: string }[];
    selectedKey: string;
    onSelect: (key: string) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.key} aria-pressed={selectedKey === option.key} onClick={() => onSelect(option.key)}>
          {option.label}
        </button>
      ))}
    </div>
  ),
}));

import SettersFilterScreen from '../setters';
import { SetterPickerList } from '../../../../src/components/filter-sheet/SetterPickerList';

// The sheet's count input for its draft, as the filter sheet serializes it.
const sheetCountInput = {
  boardName: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '1,2',
  angle: 40,
  page: 0,
  pageSize: 1,
  sortBy: 'ascents',
  sortOrder: 'desc',
  minGrade: 16,
  setter: ['bob'],
};

beforeEach(() => {
  authorQuery.failed = false;
  authorQuery.refetch.mockClear();
  setterStats.failed = false;
  setterStats.refetch.mockClear();
  setterStats.inputs = [];
  setterStats.following = [{ setterUsername: 'alice', climbCount: 5 }];
  followMock.mockReset();
  followMock.mockResolvedValue(undefined);
  emitMock.mockClear();
  headerActions.current = null;
  navMock.goBack.mockClear();
  countQuery.hook.mockClear();
  countQuery.state.count = 42;
  countQuery.state.isPlaceholderData = false;
  focus.cleanup = null;
  params.value.boardName = 'kilter';
  params.value.sizeId = '10';
  params.value.setters = undefined;
  params.value.handoffId = undefined;
  params.value.countInput = JSON.stringify(sheetCountInput);
});

// The header's trailing Apply, as the screen last set it.
function headerApply(): { label: string; onPress: () => void } {
  const trailing = headerActions.current?.trailing;
  if (!trailing) {
    throw new Error('The screen set no trailing header action');
  }
  return trailing;
}

function pressHeaderApply() {
  act(() => headerApply().onPress());
}

function lastCountCall() {
  const lastCall = countQuery.hook.mock.calls.at(-1);
  if (!lastCall) {
    throw new Error('The count query was never called');
  }
  return { input: lastCall[0], enabled: lastCall[1] };
}

describe('SettersFilterScreen', () => {
  it.each([false, true])(
    'explains missing author data and retries the failed queries (stats error: %s)',
    (statsFailed) => {
      authorQuery.failed = true;
      setterStats.failed = statsFailed;
      const { getByText, queryByText } = render(<SettersFilterScreen />);
      expect(getByText('authors.syncNeeded')).not.toBeNull();
      expect(queryByText('authors.follow')).toBeNull();
      fireEvent.click(getByText('authors.retry'));
      expect(authorQuery.refetch).toHaveBeenCalledTimes(1);
      expect(setterStats.refetch).toHaveBeenCalledTimes(statsFailed ? 1 : 0);
    },
  );
  it('shows both scopes and filters without changing the selected setters', () => {
    const { getByText, queryByText, getByLabelText } = render(<SettersFilterScreen />);
    fireEvent.click(getByLabelText('bob'));
    fireEvent.click(getByText('authors.following'));
    expect(getByText('authors.following').getAttribute('aria-pressed')).toBe('true');
    expect(getByText('authors.allSetters').getAttribute('aria-pressed')).toBe('false');
    expect(queryByText('bob')).toBeNull();
    expect(getByText('alice')).not.toBeNull();
    expect(setterStats.inputs.at(-1)?.onlyFollowedAuthors).toBe(true);
    expect(lastCountCall().input.setter).toEqual(['bob']);
    expect(followMock).not.toHaveBeenCalled();
    fireEvent.click(getByText('authors.allSetters'));
    expect(getByText('bob')).not.toBeNull();
    expect(setterStats.inputs.at(-1)?.onlyFollowedAuthors).toBeUndefined();
  });
  it('explains why a followed user’s setter appears without a direct setter follow', () => {
    setterStats.following = [{ setterUsername: 'linked', climbCount: 4 }];
    const { getByText } = render(<SettersFilterScreen />);
    fireEvent.click(getByText('authors.following'));
    expect(getByText('linked')).not.toBeNull();
    expect(getByText('authors.viaUserFollow')).not.toBeNull();
    expect(getByText('authors.followingHint')).not.toBeNull();
  });
  it('shows Clear all in the selection bar, not the header, only while setters are selected', () => {
    const { getByLabelText, getByText, queryByText } = render(<SettersFilterScreen />);

    // Nothing selected yet → no Clear all anywhere; the header holds Apply alone.
    expect(queryByText('mobile.filter.clearAll')).toBeNull();
    expect(headerActions.current?.trailingAccessory).toBeUndefined();

    // Select a setter → Clear all appears under the search, and clears.
    fireEvent.click(getByLabelText('alice'));
    expect(headerActions.current?.trailingAccessory).toBeUndefined();
    fireEvent.click(getByText('mobile.filter.clearAll'));
    expect(queryByText('mobile.filter.clearAll')).toBeNull();
  });

  it('hands the selected setters back without apply when the screen is removed', () => {
    const { getByLabelText } = render(<SettersFilterScreen />);

    fireEvent.click(getByLabelText('alice'));

    expect(focus.cleanup).toBeTypeOf('function');
    focus.cleanup?.();

    expect(emitMock).toHaveBeenCalledTimes(1);
    // Exactly one argument: back keeps the picks as a sheet draft.
    expect(emitMock.mock.calls[0]).toEqual([{ handoffId: '', setters: ['alice'] }]);
    expect(navMock.goBack).not.toHaveBeenCalled();
  });

  it('opens a setter playlist without handing the filter draft back', () => {
    const { getByText } = render(<SettersFilterScreen />);
    fireEvent.click(getByText('alice'));
    expect(navMock.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/climbs/setter/[username]',
      params: { username: 'alice' },
    });
    expect(emitMock).not.toHaveBeenCalled();
  });

  it('follows an accountless setter from its row', async () => {
    const { getByText } = render(<SettersFilterScreen />);
    fireEvent.click(getByText('authors.follow'));
    expect(followMock).toHaveBeenCalledWith({ kind: 'setter', identifier: 'bob', follow: true });
    await waitFor(() =>
      expect((getByText('authors.follow').closest('button') as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it('gates only pending setters and keeps independent requests locked until each settles', async () => {
    let resolveBob!: () => void;
    let resolveAlice!: () => void;
    followMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBob = resolve;
        }),
    );
    followMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveAlice = resolve;
        }),
    );
    const { getByText } = render(<SettersFilterScreen />);
    const bob = getByText('authors.follow').closest('button') as HTMLButtonElement;
    const alice = getByText('authors.unfollow').closest('button') as HTMLButtonElement;
    fireEvent.click(bob);
    expect(bob.disabled).toBe(true);
    expect(alice.disabled).toBe(false);
    fireEvent.click(alice);
    expect(alice.disabled).toBe(true);
    fireEvent.click(bob);
    expect(followMock).toHaveBeenCalledTimes(2);
    await act(async () => resolveAlice());
    expect(alice.disabled).toBe(false);
    expect(bob.disabled).toBe(true);
    await act(async () => resolveBob());
    expect(bob.disabled).toBe(false);
  });

  it('names the setter in each accessible follow action', () => {
    const { getByRole } = render(<SettersFilterScreen />);
    expect(getByRole('button', { name: 'authors.unfollow: alice' })).not.toBeNull();
    expect(getByRole('button', { name: 'authors.follow: bob' })).not.toBeNull();
  });

  it('shows mutation failure and unlocks its setter for retry', async () => {
    followMock.mockRejectedValueOnce(new Error('Offline write failed'));
    const { getByText, findByText } = render(<SettersFilterScreen />);
    fireEvent.click(getByText('authors.follow'));
    expect(await findByText('authors.followError')).not.toBeNull();
    expect((getByText('authors.follow').closest('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('searches setters with the text typed, once the typing settles', () => {
    vi.useFakeTimers();
    try {
      const { getByPlaceholderText } = render(<SettersFilterScreen />);
      const input = getByPlaceholderText('mobile.filter.searchSetters');
      fireEvent.change(input, { target: { value: 'al' } });
      fireEvent.change(input, { target: { value: 'ali' } });
      expect(setterStats.inputs.at(-1)).not.toHaveProperty('search');

      act(() => {
        vi.advanceTimersByTime(250);
      });

      expect(setterStats.inputs.at(-1)?.search).toBe('ali');
    } finally {
      vi.useRealTimers();
    }
  });

  it('echoes the handoffId route param in the back handoff and in Show climbs', () => {
    params.value.handoffId = 'filter-picker-4';
    params.value.setters = JSON.stringify(['bob']);
    render(<SettersFilterScreen />);

    focus.cleanup?.();
    expect(emitMock).toHaveBeenLastCalledWith({ handoffId: 'filter-picker-4', setters: ['bob'] });

    pressHeaderApply();
    expect(emitMock).toHaveBeenLastCalledWith({ handoffId: 'filter-picker-4', setters: ['bob'], apply: true });
  });

  it('seeds the selection from the route param', () => {
    params.value.setters = JSON.stringify(['bob']);
    render(<SettersFilterScreen />);

    focus.cleanup?.();

    expect(emitMock).toHaveBeenCalledWith({ handoffId: '', setters: ['bob'] });
  });

  it('toggles a seeded setter off', () => {
    params.value.setters = JSON.stringify(['alice']);
    const { getByLabelText } = render(<SettersFilterScreen />);

    fireEvent.click(getByLabelText('alice'));
    focus.cleanup?.();

    expect(emitMock).toHaveBeenCalledWith({ handoffId: '', setters: [] });
  });

  it('falls back to an empty selection for a malformed setters param', () => {
    params.value.setters = 'not-json';
    render(<SettersFilterScreen />);

    focus.cleanup?.();

    expect(emitMock).toHaveBeenCalledWith({ handoffId: '', setters: [] });
  });

  describe('Show N climbs header action', () => {
    it('labels the header action with the live count', () => {
      render(<SettersFilterScreen />);

      expect(headerApply().label).toBe('mobile.filter.showCount:42');
      expect(lastCountCall().enabled).toBe(true);
    });

    it('shows the plain Apply label while the held count still belongs to the previous picks', () => {
      countQuery.state.isPlaceholderData = true;
      render(<SettersFilterScreen />);

      expect(headerApply().label).toBe('mobile.filter.apply');
    });

    it.each([
      ['missing', undefined],
      ['not JSON', 'not-json'],
      ['missing board fields', JSON.stringify({ boardName: 'kilter' })],
      ['an array', JSON.stringify([sheetCountInput])],
    ])('falls back to the plain Apply label when the count input is %s', (_label, countInput) => {
      params.value.countInput = countInput;
      render(<SettersFilterScreen />);

      expect(headerApply().label).toBe('mobile.filter.apply');
      expect(lastCountCall().enabled).toBe(false);
    });

    it('counts the picked setters on top of the sheet draft, and omits setter when none are picked', () => {
      params.value.setters = JSON.stringify(['bob']);
      const { getByLabelText } = render(<SettersFilterScreen />);

      fireEvent.click(getByLabelText('alice'));
      expect(lastCountCall().input).toEqual({ ...sheetCountInput, setter: ['bob', 'alice'] });

      fireEvent.click(getByLabelText('alice'));
      fireEvent.click(getByLabelText('bob'));
      const { setter: _sheetSetters, ...draftWithoutSetters } = sheetCountInput;
      expect(lastCountCall().input).toEqual(draftWithoutSetters);
      expect(lastCountCall().input).not.toHaveProperty('setter');
    });

    it('applies with the picks and pops the route', () => {
      const { getByLabelText } = render(<SettersFilterScreen />);

      fireEvent.click(getByLabelText('alice'));
      pressHeaderApply();

      expect(emitMock).toHaveBeenCalledTimes(1);
      expect(emitMock).toHaveBeenCalledWith({ handoffId: '', setters: ['alice'], apply: true });
      expect(navMock.goBack).toHaveBeenCalledTimes(1);
    });

    it('does not hand the selection back again when the pop blurs the screen, or on a second tap', () => {
      const { getByLabelText } = render(<SettersFilterScreen />);

      fireEvent.click(getByLabelText('alice'));
      pressHeaderApply();
      pressHeaderApply();
      focus.cleanup?.();

      expect(emitMock).toHaveBeenCalledTimes(1);
      expect(navMock.goBack).toHaveBeenCalledTimes(1);
    });
  });

  // Issue #5642: a Woods list keeps only the browsed angle's climbs unless the
  // draft's "Other angles" switch is on, so the picker has to count the same
  // climbs — or it offers a setter whose climbs the list cannot show.
  describe('Other angles', () => {
    const woodsCountInput = { ...sheetCountInput, boardName: 'woods', sizeId: 1 };

    beforeEach(() => {
      params.value.boardName = 'woods';
      params.value.sizeId = '1';
    });

    it('asks for every angle on Woods when the draft has the switch on', () => {
      params.value.countInput = JSON.stringify({ ...woodsCountInput, crossAngleStats: true });
      render(<SettersFilterScreen />);

      expect(setterStats.inputs.at(-1)?.crossAngleStats).toBe(true);
      // The header action counts the same opted-in search the sheet would apply.
      expect(lastCountCall().input.crossAngleStats).toBe(true);
    });

    it('leaves it out on Woods while the switch is off, so the picker counts this angle only', () => {
      params.value.countInput = JSON.stringify(woodsCountInput);
      render(<SettersFilterScreen />);

      expect(setterStats.inputs.at(-1)).not.toHaveProperty('crossAngleStats');
    });

    it('keeps the switch when the picker narrows to followed setters', () => {
      params.value.countInput = JSON.stringify({ ...woodsCountInput, crossAngleStats: true });
      const { getByText } = render(<SettersFilterScreen />);

      fireEvent.click(getByText('authors.following'));

      expect(setterStats.inputs.at(-1)).toMatchObject({ onlyFollowedAuthors: true, crossAngleStats: true });
    });

    it('makes a flipped switch a different setter query', () => {
      params.value.countInput = JSON.stringify(woodsCountInput);
      const { rerender } = render(<SettersFilterScreen />);
      const switchedOff = setterStats.inputs.at(-1);

      params.value.countInput = JSON.stringify({ ...woodsCountInput, crossAngleStats: true });
      rerender(<SettersFilterScreen />);

      // The input object is the query key, so a differing input is a refetch.
      expect(setterStats.inputs.at(-1)).toEqual({ ...switchedOff, crossAngleStats: true });
    });

    it('never sends it off an angle-bound board, so a Kilter query key is unchanged', () => {
      params.value.boardName = 'kilter';
      params.value.sizeId = '10';
      params.value.countInput = JSON.stringify({ ...sheetCountInput, crossAngleStats: true });
      render(<SettersFilterScreen />);

      expect(setterStats.inputs.at(-1)).not.toHaveProperty('crossAngleStats');
    });
  });
});

// The list on its own, fed the way the Logbook's picker will feed it.
describe('SetterPickerList', () => {
  function renderList(overrides: Partial<Parameters<typeof SetterPickerList>[0]> = {}) {
    const props: Parameters<typeof SetterPickerList>[0] = {
      setters: [{ setterUsername: 'cara', count: 2 }],
      isLoading: false,
      onSearchChange: vi.fn(),
      searchPlaceholder: 'Search setters',
      formatCount: (count) => `${count} logged`,
      selected: [],
      onToggle: vi.fn(),
      onClearAll: vi.fn(),
      emptyLabel: 'No setters yet',
      ...overrides,
    };
    return { ...render(<SetterPickerList {...props} />), props };
  }

  it('hands the search back once, after the typing settles', () => {
    vi.useFakeTimers();
    try {
      const { getByPlaceholderText, getByText, props } = renderList({ setters: [] });
      expect(getByText('No setters yet')).not.toBeNull();
      const input = getByPlaceholderText('Search setters');
      fireEvent.change(input, { target: { value: 'c' } });
      fireEvent.change(input, { target: { value: 'cr' } });

      act(() => {
        vi.advanceTimersByTime(249);
      });
      expect(props.onSearchChange).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(vi.mocked(props.onSearchChange).mock.calls).toEqual([['cr']]);
      // With a search typed, an empty list reads as no matches.
      expect(getByText('mobile.emptyState.noMatches.title')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('names each count with the caller\u2019s wording, and toggles from the name when there is no page to open', () => {
    const { getByText, props } = renderList();
    expect(getByText('2 logged')).not.toBeNull();
    fireEvent.click(getByText('cara'));
    expect(props.onToggle).toHaveBeenCalledWith('cara');
  });
});
