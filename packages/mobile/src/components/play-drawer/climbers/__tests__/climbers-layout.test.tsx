// @vitest-environment jsdom
// The spacing the eye notices first: level names, the gap between notes, and a
// Follow that looks like a button. Styles are read off the stand-in views.
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type StyledProps = { children?: ReactNode; style?: unknown; testID?: string; accessibilityLabel?: string };
const styled = vi.hoisted(() => ({ element: null as unknown as (props: StyledProps) => ReactNode }));
vi.mock('react-native', async () => {
  const { reactNative } = await import('./helpers/native-stubs');
  styled.element = ({ children, style, testID, accessibilityLabel }) =>
    createElement(
      'div',
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-style': JSON.stringify(Object.assign({}, ...[style].flat(5).filter(Boolean))),
      },
      children,
    );
  return { ...reactNative, View: styled.element };
});
vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../Text', async () => (await import('./helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('./helpers/native-stubs')).icon);
vi.mock('../../../Avatar', async () => (await import('./helpers/native-stubs')).avatar);
vi.mock('../../../PressableSurface', () => ({ PressableSurface: (props: StyledProps) => styled.element(props) }));
const button = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('../../../Button', () => ({
  Button: (props: Record<string, unknown>) => {
    button.props = props;
    return null;
  },
}));
vi.mock('../../../../providers/theme-provider', async () => (await import('./helpers/native-stubs')).theme);
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '1 day ago' }));

import { ClimberCellLine } from '../ClimberCell';
import { ClimberNoteRow } from '../ClimberNoteRow';
import { FollowClimberButtonView } from '../FollowClimberButtonView';
import { LogThreadLead } from '../LogThreadLead';
import { toClimberEntry } from '../climber-log-model';
import { serverLog } from './helpers/climb-logs-server';

const words = { result: () => 'Flash · 40°', graded: () => null };
const context = { boardName: 'kilter', followedUserIds: new Set<string>(), sharedSendsByUser: new Map() };
const noted = toClimberEntry(serverLog('Mika', { comment: 'Heel hook.' }), context);
const noop = () => {};
const styleOf = (element: Element | null | undefined) =>
  JSON.parse(element?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;

afterEach(cleanup);

describe('the look of the Climbers card and list', () => {
  it('lines names up from the top, whatever stands under them', () => {
    const entries = ['Jonas', 'Ada'].map((name) => toClimberEntry(serverLog(name), context));
    render(<ClimberCellLine entries={entries} columns={2} words={words} onPress={noop} />);
    expect(styleOf(screen.getByLabelText(/^Jonas/))).toMatchObject({ alignItems: 'flex-start', minHeight: 56 });
  });

  it('lets the 44 pt buttons be the gap under a note, and adds one only where there are none', () => {
    const withButtons = render(
      <ClimberNoteRow entry={noted} words={words} onPress={noop} renderSocial={() => <i>like</i>} />,
    );
    const row = styleOf(withButtons.container.firstElementChild);
    expect([row.paddingVertical, row.paddingBottom]).toEqual([undefined, undefined]);

    const without = render(<ClimberNoteRow entry={noted} words={words} onPress={noop} />);
    expect(styleOf(without.container.firstElementChild).paddingBottom).toBe(16);
  });

  it("keeps a thread's first avatar off the line under the top bar", () => {
    const { container } = render(<LogThreadLead log={noted.log} words={words} social={null} />);
    expect(styleOf(container.firstElementChild).paddingTop).toBe(12);
  });

  it('draws Follow as the solid capsule, small, on a full-size target', () => {
    render(<FollowClimberButtonView name="Mika" requested={false} loading={false} onPress={noop} />);
    expect(button.props).toMatchObject({
      title: 'Follow',
      accessibilityLabel: 'Follow Mika',
      variant: 'tonal',
      over: 'glass',
      size: 'small',
      minHeight: 44,
    });
  });
});
