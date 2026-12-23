// @vitest-environment jsdom
//
// The list under the gym map's search field (verdict §2.3): typed rows in a
// FlashList, sized to its rows up to the cap above the keyboard.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import type { FinderGym, SearchSuggestion } from '@boardsesh/gym-finder';
import type { GymFinderCopy } from '../../../lib/gym-map/use-gym-finder-copy';
import { gymMapSuggestionItems, MAX_YOUR_GYMS } from '../../../lib/gym-map/gym-map-suggestion-items';

type Children = { children?: ReactNode };
type ListProps = {
  data: { key: string }[];
  renderItem: (info: { item: { key: string } }) => ReactNode;
  keyExtractor: (item: { key: string }) => string;
  keyboardShouldPersistTaps?: string;
  onContentSizeChange?: (width: number, height: number) => void;
  ListFooterComponent?: ReactNode;
  maintainVisibleContentPosition?: { disabled?: boolean };
};

const list = vi.hoisted(() => ({ props: null as ListProps | null, scrollToOffset: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children, testID, style }: Children & { testID?: string; style?: unknown }) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(style) }, children),
}));
// Renders every row, the way a short list lays out.
vi.mock('@shopify/flash-list', () => ({
  FlashList: forwardRef(function FlashList(props: ListProps, ref) {
    list.props = props;
    useImperativeHandle(ref, () => ({ scrollToOffset: list.scrollToOffset }));
    return createElement(
      'ul',
      null,
      props.data.map((item) => createElement('li', { key: props.keyExtractor(item) }, props.renderItem({ item }))),
      props.ListFooterComponent,
    );
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('p', null, children) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#000', separator: '#222' } }),
}));
vi.mock('../../gym-directory/SearchSuggestionRow', () => ({
  SearchSuggestionRow: ({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID, type: 'button' }, title),
  searchSuggestionStyles: { panel: {}, sectionTitle: {}, attribution: {} },
}));

const { GymMapSuggestions } = await import('../GymMapSuggestions');

const copy = { locale: 'en-GB', render: (ref: { key: string }) => ref.key } as unknown as GymFinderCopy;

function gym(slug: string): FinderGym {
  return {
    slug,
    name: `Gym ${slug}`,
    lat: 51.5,
    lng: -0.12,
    countryCode: 'GB',
    locality: 'London',
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards: [],
    boardTypes: ['kilter'],
    origin: 'mine',
  };
}

const euston: SearchSuggestion<FinderGym> = {
  kind: 'gym',
  key: 'gym:euston',
  score: 90,
  gym: gym('euston'),
  reason: 'name',
  distanceMeters: 1200,
};
const town: SearchSuggestion<FinderGym> = {
  kind: 'place',
  key: 'place:1',
  score: 50,
  place: {
    id: 1,
    name: 'Euston',
    region: 'New South Wales',
    country: 'Australia',
    countryCode: 'AU',
    latitude: -34.58,
    longitude: 142.75,
  },
  distanceMeters: null,
};

const handlers = () => ({ onPick: vi.fn(), onPickRecent: vi.fn(), onPickGym: vi.fn(), onNearMe: vi.fn() });

afterEach(() => {
  cleanup();
  list.props = null;
});

describe('gymMapSuggestionItems', () => {
  it('lists Gyms near me, then Recent and Your gyms under their titles', () => {
    const items = gymMapSuggestionItems({
      query: '',
      suggestions: [],
      recents: [{ kind: 'place', label: 'Leeds', lat: 53.8, lng: -1.55 }],
      yourGyms: Array.from({ length: 7 }, (_, index) => gym(`mine-${index}`)),
    });
    expect(items.map((item) => item.kind)).toEqual([
      'nearMe',
      'section',
      'recent',
      'section',
      ...Array.from({ length: MAX_YOUR_GYMS }, () => 'yourGym'),
    ]);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it('lists only the ranked rows while typing, and nothing for no match', () => {
    const query = 'euston';
    expect(gymMapSuggestionItems({ query, suggestions: [euston, town], recents: [], yourGyms: [] })).toHaveLength(2);
    expect(gymMapSuggestionItems({ query, suggestions: [], recents: [], yourGyms: [gym('a')] })).toEqual([]);
  });
});

describe('GymMapSuggestions', () => {
  it('renders the rows in a FlashList that keeps taps while the keyboard is up', () => {
    const on = handlers();
    render(
      createElement(GymMapSuggestions, {
        query: 'euston',
        suggestions: [euston, town],
        recents: [],
        yourGyms: [],
        units: 'metric',
        copy,
        ...on,
      }),
    );
    expect(list.props?.keyboardShouldPersistTaps).toBe('handled');
    fireEvent.click(screen.getByTestId('gym-map-suggestion-place:1'));
    expect(on.onPick).toHaveBeenCalledWith(town);
    expect(screen.getByText('mobile.gyms.placesAttribution')).toBeTruthy();
  });

  it('sizes to its rows once measured, never past the cap', () => {
    const props = { query: '', suggestions: [], recents: [], yourGyms: [], units: 'metric' as const, copy };
    render(createElement(GymMapSuggestions, { ...props, maxHeight: 200, ...handlers() }));
    const height = () => JSON.parse(screen.getByTestId('gym-map-suggestions').dataset.style ?? '[]')[1].height;
    // Gyms near me alone, estimated before the list reports its size.
    expect(height()).toBe(48);
    act(() => list.props?.onContentSizeChange?.(300, 52));
    expect(height()).toBe(52);
    act(() => list.props?.onContentSizeChange?.(300, 900));
    expect(height()).toBe(200);
  });

  it('starts every new set of results at its first row, the Enter target (a06)', () => {
    const props = { query: 'bristol', recents: [], yourGyms: [], units: 'metric' as const, copy, ...handlers() };
    const view = render(createElement(GymMapSuggestions, { ...props, suggestions: [euston] }));
    // FlashList would keep the old top row in place and push a new first row above the edge.
    expect(list.props?.maintainVisibleContentPosition).toEqual({ disabled: true });
    list.scrollToOffset.mockClear();
    view.rerender(createElement(GymMapSuggestions, { ...props, suggestions: [town, euston] }));
    expect(list.scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });

  it('shows nothing for a typed search with no match', () => {
    const props = { query: 'xyzzy', suggestions: [], recents: [], yourGyms: [], units: 'metric' as const, copy };
    render(createElement(GymMapSuggestions, { ...props, ...handlers() }));
    expect(screen.queryByTestId('gym-map-suggestions')).toBeNull();
  });
});
