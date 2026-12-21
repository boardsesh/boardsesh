// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { storyUpcomingComp } from '../../../dev/fixtures/comp-live';
import { compLeadUpOf, type CompLeadUpStage } from '../../../lib/comps/comp-lead-up';
import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../../chrome/native-header-action-context';

type Children = { children?: ReactNode };
type Layout = (event: { nativeEvent: { layout: { width: number } } }) => void;

const layouts = vi.hoisted(() => ({ latest: null as Layout | null }));

vi.mock('react-native', () => ({
  View: ({ children, onLayout }: Children & { onLayout?: Layout }) => {
    if (onLayout) {
      layouts.latest = onLayout;
    }
    return createElement('div', { 'data-testid': onLayout ? 'measured-slot' : undefined }, children);
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: { primary: '#9784ff' }, systemColors: new Proxy({}, { get: () => '#888' }) }),
}));
vi.mock('../../../theme/typography', () => ({ CHROME_LABEL_MAX_FONT_SCALE: 1.2 }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../Text', () => ({
  Text: ({
    children,
    testID,
    adjustsFontSizeToFit,
    ellipsizeMode,
  }: Children & { testID?: string; adjustsFontSizeToFit?: boolean; ellipsizeMode?: string }) =>
    createElement(
      'span',
      { 'data-testid': testID, 'data-fit': adjustsFontSizeToFit ? 'shrink' : (ellipsizeMode ?? 'none') },
      children,
    ),
}));
vi.mock('../../queue-control/HeaderStatusCapsule', async () => {
  const { useContext } = await vi.importActual<typeof import('react')>('react');
  const context = await vi.importActual<typeof import('../../chrome/native-header-action-context')>(
    '../../chrome/native-header-action-context',
  );
  const headerCapsuleCompact = (width: number | undefined) => width != null && width < 100;
  return {
    headerCapsuleCompact,
    useHeaderCapsuleCompact: () => headerCapsuleCompact(useContext(context.NativeTitleMaxWidthContext)),
    HeaderStatusCapsule: ({ children, accessibilityLabel }: Children & { accessibilityLabel: string }) =>
      createElement('button', { type: 'button', 'aria-label': accessibilityLabel }, children),
  };
});
vi.mock('../../queue-control/WallCapsuleSwipe', () => ({
  WallCapsuleSwipe: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../queue-control/use-wall-capsule-dismiss', () => ({
  useWallCapsuleDismiss: () => ({ consumePanned: () => false, dismiss: () => {}, gesture: null, animatedStyle: null }),
}));

import { CompLeadUpCapsule } from '../CompLeadUpCapsule';

const STARTS_AT = '2027-01-16T18:00:00.000Z';

function leadUpFor(stage: CompLeadUpStage) {
  return compLeadUpOf(storyUpcomingComp(STARTS_AT, stage === 'live' ? 'live' : 'scheduled'), stage);
}

/** The capsule in UIKit's title view, bound to `width`. */
function renderInTitleSlot(stage: CompLeadUpStage, width: number) {
  return render(
    <NativeHeaderActionContext.Provider value={true}>
      <NativeTitleMaxWidthContext.Provider value={width}>
        <CompLeadUpCapsule leadUp={leadUpFor(stage)} onPress={vi.fn()} onHide={vi.fn()} />
      </NativeTitleMaxWidthContext.Provider>
    </NativeHeaderActionContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  layouts.latest = null;
});

describe('CompLeadUpCapsule', () => {
  it('puts the short line over the comp name where the slot has room', () => {
    renderInTitleSlot('week', 151);
    expect(screen.getByTestId('comp-lead-up-headline').textContent).toMatch(/^climber\.capsule\.week /);
    // The when never cuts: it shrinks with large text rather than end in "…".
    expect(screen.getByTestId('comp-lead-up-headline').getAttribute('data-fit')).toBe('shrink');
    // The comp's own name is the one line that may cut.
    expect(screen.getByTestId('comp-lead-up-name').textContent).toBe('Winter ladder');
    expect(screen.getByTestId('comp-lead-up-name').getAttribute('data-fit')).toBe('tail');
    expect(screen.queryByTestId('comp-lead-up-when')).toBeNull();
  });

  it.each(['week', 'today', 'live'] as const)('drops the comp name in a compact slot: %s', (stage) => {
    renderInTitleSlot(stage, 96);
    expect(screen.getByTestId('comp-lead-up-headline').textContent).toBe(`climber.capsule.compact.${stage}.title`);
    expect(screen.getByTestId('comp-lead-up-when').textContent).toMatch(
      new RegExp(`^climber\\.capsule\\.compact\\.${stage}\\.when`),
    );
    for (const line of ['comp-lead-up-headline', 'comp-lead-up-when']) {
      expect(screen.getByTestId(line).getAttribute('data-fit')).toBe('shrink');
    }
    expect(screen.queryByTestId('comp-lead-up-name')).toBeNull();
    expect(screen.queryByText('Winter ladder')).toBeNull();
    // A screen reader still hears which comp.
    expect(screen.getByRole('button').getAttribute('aria-label')).toMatch(/, Winter ladder$/);
  });

  it('measures the Android app bar slot, which has no bound, under the same rule', () => {
    render(<CompLeadUpCapsule leadUp={leadUpFor('today')} onPress={vi.fn()} onHide={vi.fn()} />);
    // Unmeasured, the one-line form, as an unknown bound is never compact.
    expect(screen.getByTestId('measured-slot')).toBeTruthy();
    expect(screen.getByTestId('comp-lead-up-name')).toBeTruthy();
    act(() => layouts.latest?.({ nativeEvent: { layout: { width: 90 } } }));
    expect(screen.getByTestId('comp-lead-up-when')).toBeTruthy();
    expect(screen.queryByTestId('comp-lead-up-name')).toBeNull();
    act(() => layouts.latest?.({ nativeEvent: { layout: { width: 200 } } }));
    expect(screen.getByTestId('comp-lead-up-name')).toBeTruthy();
  });

  it('adds no measuring wrapper inside a UIKit title view, so the title stays intrinsic', () => {
    renderInTitleSlot('live', 210);
    expect(screen.queryByTestId('measured-slot')).toBeNull();
  });
});
