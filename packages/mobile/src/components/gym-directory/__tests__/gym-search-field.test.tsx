// @vitest-environment jsdom
//
// The native gym search suggests towns as the climber types, like the browser
// field, so "search a town" works with location off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, useEffect, useState, type ReactNode } from 'react';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { GymSuggestion } from '../use-gym-name-suggestions';

type Children = { children?: ReactNode; testID?: string };

const request = vi.hoisted(() => vi.fn());
const onSelect = vi.hoisted(() => vi.fn());
const onFocusChange = vi.hoisted(() => vi.fn());
type LayoutHandler = (event: { nativeEvent: { layout: { y: number; height: number } } }) => void;
vi.mock('react-native', () => ({
  // The field sits 20 down its parent and is 44 tall.
  View: ({ children, testID, onLayout }: Children & { onLayout?: LayoutHandler }) => {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { y: 20, height: 44 } } }), [onLayout]);
    return createElement('div', { 'data-testid': testID }, children);
  },
  ScrollView: ({
    children,
    testID,
    style,
    keyboardShouldPersistTaps,
  }: Children & { style?: { maxHeight?: number }; keyboardShouldPersistTaps?: string }) =>
    createElement(
      'div',
      {
        'data-testid': testID,
        'data-max-height': String(style?.maxHeight),
        'data-persist-taps': keyboardShouldPersistTaps,
      },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../hooks/use-typography-styles', () => ({
  useTypographyStyles: (create: (scale: { callout: { fontSize: number } }) => unknown) =>
    create({ callout: { fontSize: 16 } }),
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12 },
  borderRadius: { lg: 12 },
  shadows: { md: {} },
}));
vi.mock('../../AccessibleTextInput', () => ({
  AccessibleTextInput: ({
    value,
    onChangeText,
    onFocus,
    onBlur,
    onSubmitEditing,
    selectTextOnFocus,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    onFocus: () => void;
    onBlur: () => void;
    onSubmitEditing: () => void;
    selectTextOnFocus?: boolean;
  }) =>
    createElement('input', {
      value,
      'data-testid': 'gym-search-input',
      'data-select-on-focus': String(Boolean(selectTextOnFocus)),
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      onFocus,
      onBlur,
      onKeyDown: (event: { key: string }) => {
        if (event.key === 'Enter') {
          onSubmitEditing();
        }
      },
    }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Children & { onPress?: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': testID }, children),
}));

import { GymSearchField } from '../GymSearchField';

const AMSTERDAM: PlaceSuggestion = {
  id: 2759794,
  name: 'Amsterdam',
  region: 'North Holland',
  country: 'Netherlands',
  countryCode: 'NL',
  latitude: 52.374,
  longitude: 4.8897,
};

function SearchHarness() {
  const [text, setText] = useState('');
  const [hasSelectedPlace, setHasSelectedPlace] = useState(false);
  return (
    <GymSearchField
      text={text}
      hasSelectedPlace={hasSelectedPlace}
      isGeocoding={false}
      onChangeText={(next) => {
        setHasSelectedPlace(false);
        setText(next);
      }}
      onSelectPlace={(place) => {
        onSelect(place);
        setText(placeSuggestionLabel(place));
        setHasSelectedPlace(true);
      }}
      onSubmit={vi.fn()}
      onClear={vi.fn()}
      onFocusChange={onFocusChange}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  request.mockResolvedValue({ searchPlaces: [AMSTERDAM] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function typeTown(screen: ReturnType<typeof render>) {
  fireEvent.focus(screen.getByTestId('gym-search-input'));
  fireEvent.change(screen.getByTestId('gym-search-input'), { target: { value: 'amster' } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

describe('native gym search', () => {
  it('suggests towns once the text has been still, and hands the picked one over', async () => {
    const screen = render(<SearchHarness />);
    fireEvent.focus(screen.getByTestId('gym-search-input'));
    expect(onFocusChange).toHaveBeenLastCalledWith(true);
    fireEvent.change(screen.getByTestId('gym-search-input'), { target: { value: 'amster' } });
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ variables: { query: 'amster' } }));

    fireEvent.click(screen.getByTestId(`gym-search-place-${AMSTERDAM.id}`));
    expect(onSelect).toHaveBeenCalledWith(AMSTERDAM);
    // A chosen town is not looked up again, and its suggestions close.
    expect(screen.queryByTestId('gym-search-places')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(request).toHaveBeenCalledOnce();
    // Focusing the picked town selects its label, so typing replaces it.
    expect(screen.getByTestId('gym-search-input').getAttribute('data-select-on-focus')).toBe('true');
  });

  it('hides the towns when the field loses focus, and shows them again on focus', async () => {
    const screen = render(<SearchHarness />);
    await typeTown(screen);
    expect(screen.getByTestId('gym-search-places')).toBeTruthy();
    fireEvent.blur(screen.getByTestId('gym-search-input'));
    expect(onFocusChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByTestId('gym-search-places')).toBeNull();
    fireEvent.focus(screen.getByTestId('gym-search-input'));
    expect(screen.getByTestId('gym-search-places')).toBeTruthy();
  });

  it('closes the towns on submit until the text changes', async () => {
    const screen = render(<SearchHarness />);
    await typeTown(screen);
    fireEvent.keyDown(screen.getByTestId('gym-search-input'), { key: 'Enter' });
    expect(screen.queryByTestId('gym-search-places')).toBeNull();
    fireEvent.change(screen.getByTestId('gym-search-input'), { target: { value: 'amste' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(screen.getByTestId('gym-search-places')).toBeTruthy();
  });

  it('does not look up fewer than three characters', async () => {
    const screen = render(<SearchHarness />);
    fireEvent.change(screen.getByTestId('gym-search-input'), { target: { value: 'am' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gym-search-places')).toBeNull();
  });
});

describe('native gym search, towns listed by the screen', () => {
  function InlineHarness({ onSuggestions }: { onSuggestions: (places: readonly PlaceSuggestion[]) => void }) {
    const [text, setText] = useState('');
    const [hasSelectedPlace, setHasSelectedPlace] = useState(false);
    return (
      <GymSearchField
        text={text}
        hasSelectedPlace={hasSelectedPlace}
        isGeocoding={false}
        onChangeText={(next) => {
          setHasSelectedPlace(false);
          setText(next);
        }}
        onSelectPlace={(place) => {
          onSelect(place);
          setText(placeSuggestionLabel(place));
          setHasSelectedPlace(true);
        }}
        onSubmit={vi.fn()}
        onClear={vi.fn()}
        suggestionsPlacement="inline"
        onSuggestionsChange={onSuggestions}
      />
    );
  }

  it('floats nothing and hands the towns over, keeping them through a blur', async () => {
    const onSuggestions = vi.fn();
    const screen = render(<InlineHarness onSuggestions={onSuggestions} />);
    await typeTown(screen);
    expect(screen.queryByTestId('gym-search-places')).toBeNull();
    expect(onSuggestions).toHaveBeenLastCalledWith([AMSTERDAM]);
    // A drag of the list closes the keyboard; the towns stay listed so the tap lands.
    fireEvent.blur(screen.getByTestId('gym-search-input'));
    expect(onSuggestions).toHaveBeenLastCalledWith([AMSTERDAM]);
  });

  it('hands over none once the search is submitted', async () => {
    const onSuggestions = vi.fn();
    const screen = render(<InlineHarness onSuggestions={onSuggestions} />);
    await typeTown(screen);
    fireEvent.keyDown(screen.getByTestId('gym-search-input'), { key: 'Enter' });
    expect(onSuggestions).toHaveBeenLastCalledWith([]);
  });
});

describe('native gym search on the gym map: gyms above towns', () => {
  const EUSTON_WALL = { uuid: 'g-euston', name: 'EustonWall Climbing Centre' } as GymFinderGym;
  const onSelectGym = vi.fn();
  const onSubmit = vi.fn();

  function MapHarness({ gyms, suggestionsBottom }: { gyms: readonly GymSuggestion[]; suggestionsBottom?: number }) {
    const [text, setText] = useState('');
    return (
      <GymSearchField
        text={text}
        hasSelectedPlace={false}
        isGeocoding={false}
        onChangeText={setText}
        onSelectPlace={onSelect}
        gymSuggestions={gyms}
        onSelectGym={onSelectGym}
        onSubmit={onSubmit}
        onClear={vi.fn()}
        suggestionsBottom={suggestionsBottom}
      />
    );
  }

  it('floats three gyms and three towns at most, gyms first', async () => {
    const gyms = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ gym: { uuid: id, name: id } as GymFinderGym, detail: null }));
    const places = [1, 2, 3, 4, 5].map((id) => ({ ...AMSTERDAM, id }));
    request.mockResolvedValue({ searchPlaces: places });
    const screen = render(<MapHarness gyms={gyms} />);
    await typeTown(screen);
    const rows = [...screen.getByTestId('gym-search-places').querySelectorAll('button')].map(
      (button) => button.dataset.testid,
    );
    expect(rows).toEqual([
      'gym-search-gym-a',
      'gym-search-gym-b',
      'gym-search-gym-c',
      'gym-search-place-1',
      'gym-search-place-2',
      'gym-search-place-3',
    ]);
  });

  it('scrolls the suggestions above the keyboard, and keeps a tap on a row while it is up', async () => {
    const screen = render(<MapHarness gyms={[{ gym: EUSTON_WALL, detail: null }]} suggestionsBottom={300} />);
    await typeTown(screen);
    const list = screen.getByTestId('gym-search-places-scroll');
    // 300 to the keyboard, less the field's 64 and the 4 + 8 gaps around the list.
    expect(list.dataset.maxHeight).toBe('224');
    expect(list.dataset.persistTaps).toBe('handled');
  });

  it('keeps one row of room when the keyboard leaves almost none', async () => {
    const screen = render(<MapHarness gyms={[{ gym: EUSTON_WALL, detail: null }]} suggestionsBottom={90} />);
    await typeTown(screen);
    expect(screen.getByTestId('gym-search-places-scroll').dataset.maxHeight).toBe('44');
  });

  it('lists the matching gym first, then the towns', async () => {
    const screen = render(<MapHarness gyms={[{ gym: EUSTON_WALL, detail: 'London · 2.3 km' }]} />);
    await typeTown(screen);
    const rows = [...screen.getByTestId('gym-search-places').querySelectorAll('button')].map(
      (button) => button.dataset.testid,
    );
    expect(rows).toEqual([`gym-search-gym-${EUSTON_WALL.uuid}`, `gym-search-place-${AMSTERDAM.id}`]);
    fireEvent.click(screen.getByTestId(`gym-search-gym-${EUSTON_WALL.uuid}`));
    expect(onSelectGym).toHaveBeenCalledWith(EUSTON_WALL);
  });

  it('opens row 1 on Enter: the gym before any town', async () => {
    const screen = render(<MapHarness gyms={[{ gym: EUSTON_WALL, detail: null }]} />);
    await typeTown(screen);
    fireEvent.keyDown(screen.getByTestId('gym-search-input'), { key: 'Enter' });
    expect(onSelectGym).toHaveBeenCalledWith(EUSTON_WALL);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('opens the first town on Enter when no gym matches', async () => {
    const screen = render(<MapHarness gyms={[]} />);
    await typeTown(screen);
    fireEvent.keyDown(screen.getByTestId('gym-search-input'), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(AMSTERDAM);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits the text on Enter when nothing is shown', () => {
    const screen = render(<MapHarness gyms={[]} />);
    fireEvent.focus(screen.getByTestId('gym-search-input'));
    fireEvent.change(screen.getByTestId('gym-search-input'), { target: { value: 'N1 9' } });
    fireEvent.keyDown(screen.getByTestId('gym-search-input'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSelectGym).not.toHaveBeenCalled();
  });
});
